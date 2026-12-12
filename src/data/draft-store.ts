// On-device draft storage (plan 14a, D-19/S17/P9): IndexedDB
// `st-drafts`, store `drafts`, partitioned per account. The map key
// is `${accountHash}:${draftKeyString}` where accountHash is the
// SHA-256 hex of the account id ("signed-out" when signed out) —
// never a pen name, never a raw account id. Values are
// `{accountHash, draft}`. Drafts never leave the device; a rejected
// write rejects its promise (the HTTP client toasts) and fires the
// optional onSaveFailure callback — silent loss is a defect.
import type { Draft, DraftKey } from "@/domain/types";

export const DRAFT_DB_NAME = "st-drafts";
export const DRAFT_STORE_NAME = "drafts";
export const SIGNED_OUT_PARTITION = "signed-out";

export function draftKeyString(key: DraftKey): string {
  return key.kind === "stitch" ? `stitch:${key.threadId}` : "new-thread";
}

export function draftKeyOf(draft: Draft): DraftKey {
  return draft.kind === "stitch"
    ? { kind: "stitch", threadId: draft.threadId }
    : { kind: "new-thread" };
}

function fnvFallbackHash(input: string): string {
  // Partition key only, never a credential — used only where
  // crypto.subtle is absent (same precedent as the sound provider).
  let hash = 0x811c9dc5;
  let out = "";
  for (let round = 0; round < 4; round += 1) {
    for (let i = 0; i < input.length; i += 1) {
      hash ^= input.charCodeAt(i) + round;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    out += hash.toString(16).padStart(8, "0");
    hash = Math.imul(hash ^ 0x9e3779b9, 0x01000193) >>> 0;
  }
  return out;
}

/** SHA-256 hex of an account id; "signed-out" when signed out. */
export async function accountHashFor(
  accountId: string | null,
): Promise<string> {
  if (accountId === null) return SIGNED_OUT_PARTITION;
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return fnvFallbackHash(accountId);
    const digest = await subtle.digest(
      "SHA-256",
      new TextEncoder().encode(accountId),
    );
    return [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return fnvFallbackHash(accountId);
  }
}

export type DraftStoreRecord = { accountHash: string; draft: Draft };

export type DraftStore = {
  getDrafts(accountHash: string): Promise<Draft[]>;
  saveDraft(accountHash: string, draft: Draft): Promise<void>;
  discardDraft(accountHash: string, key: DraftKey): Promise<void>;
  transferSignedOutDraft(
    key: DraftKey,
    accountHash: string,
  ): Promise<void>;
  wipeExcept(accountHash: string, preserve?: readonly string[]): Promise<void>;
};

export type DraftStoreDeps = {
  /** Fired (in addition to the rejection) when a write fails. */
  onSaveFailure?: () => void;
  /** Test seam; defaults to the global indexedDB. */
  indexedDB?: IDBFactory;
};

function idbError(message: string): Error {
  return new Error(message);
}

export function createDraftStore(deps: DraftStoreDeps = {}): DraftStore {
  const queues = new Map<string, Promise<void>>();

  function factory(): IDBFactory {
    const idb = deps.indexedDB ?? globalThis.indexedDB;
    if (!idb) throw idbError("indexeddb unavailable");
    return idb;
  }

  function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = factory().open(DRAFT_DB_NAME, 1);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DRAFT_STORE_NAME)) {
          request.result.createObjectStore(DRAFT_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? idbError("idb open failed"));
    });
  }

  // Per-key promise queue: operations for one IDB key apply in call
  // order even when callers do not await (D-19, code#10).
  function enqueue<T>(queueKey: string, op: () => Promise<T>): Promise<T> {
    const previous = queues.get(queueKey) ?? Promise.resolve();
    const chained = previous.then(op);
    const tail = chained.then(
      () => undefined,
      () => undefined,
    );
    queues.set(queueKey, tail);
    void tail.then(() => {
      if (queues.get(queueKey) === tail) queues.delete(queueKey);
    });
    return chained;
  }

  async function withStore<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T> | void,
  ): Promise<T> {
    const db = await openDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(DRAFT_STORE_NAME, mode);
        let result: T;
        let requestError: unknown = null;
        const request = run(tx.objectStore(DRAFT_STORE_NAME));
        if (request) {
          request.onsuccess = () => {
            result = request.result;
          };
          request.onerror = () => {
            requestError = request.error;
          };
        }
        tx.oncomplete = () => {
          if (requestError !== null) {
            reject(requestError);
          } else {
            resolve(result);
          }
        };
        tx.onerror = () => reject(tx.error ?? requestError ?? idbError("idb tx failed"));
        tx.onabort = () => reject(tx.error ?? idbError("idb tx aborted"));
      });
    } finally {
      db.close();
    }
  }

  function keyFor(accountHash: string, draftKey: string): string {
    return `${accountHash}:${draftKey}`;
  }

  async function readRecord(
    accountHash: string,
    draftKey: string,
  ): Promise<DraftStoreRecord | undefined> {
    return withStore("readonly", (store) =>
      store.get(keyFor(accountHash, draftKey)),
    );
  }

  const store: DraftStore = {
    async getDrafts(accountHash) {
      const records = await withStore<DraftStoreRecord[]>("readonly", (s) =>
        s.getAll(),
      );
      return (records ?? [])
        .filter((record) => record && record.accountHash === accountHash)
        .map((record) => record.draft)
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    },

    saveDraft(accountHash, draft) {
      const draftKey = draftKeyString(draftKeyOf(draft));
      return enqueue(keyFor(accountHash, draftKey), async () => {
        try {
          await withStore("readwrite", (s) =>
            s.put({ accountHash, draft }, keyFor(accountHash, draftKey)),
          );
        } catch (error) {
          deps.onSaveFailure?.();
          throw error;
        }
      });
    },

    discardDraft(accountHash, key) {
      const draftKey = draftKeyString(key);
      return enqueue(keyFor(accountHash, draftKey), async () => {
        await withStore("readwrite", (s) =>
          s.delete(keyFor(accountHash, draftKey)),
        );
      });
    },

    transferSignedOutDraft(key, accountHash) {
      const draftKey = draftKeyString(key);
      const sourceKey = keyFor(SIGNED_OUT_PARTITION, draftKey);
      return enqueue(sourceKey, async () => {
        const record = await readRecord(SIGNED_OUT_PARTITION, draftKey);
        if (!record) return;
        await withStore("readwrite", (s) =>
          s.put(
            { accountHash, draft: record.draft },
            keyFor(accountHash, draftKey),
          ),
        );
        await withStore("readwrite", (s) => s.delete(sourceKey));
      });
    },

    wipeExcept(accountHash, preserve) {
      const keep = new Set([accountHash, ...(preserve ?? [])]);
      // Queue behind every pending per-key write so a straggler save
      // cannot resurrect a wiped partition.
      const pending = [...queues.values()];
      const run = async () => {
        const records = await withStore<DraftStoreRecord[]>("readonly", (s) =>
          s.getAll(),
        );
        const allKeys = await withStore<IDBValidKey[]>("readonly", (s) =>
          s.getAllKeys(),
        );
        const keepPrefixes = [...keep].map((hash) => `${hash}:`);
        const doomed = (allKeys ?? []).filter(
          (key) => typeof key === "string" && !keepPrefixes.some((p) => key.startsWith(p)),
        );
        void records;
        if (doomed.length === 0) return;
        await withStore("readwrite", (s) => {
          for (const key of doomed) s.delete(key);
        });
      };
      // Chain onto all current tails without a queue key of its own.
      const chained = Promise.allSettled(pending).then(run);
      return chained;
    },
  };

  return store;
}

/** The shared on-device store (gate transfer and HTTP client). */
export const draftStore: DraftStore = createDraftStore();

/**
 * In-memory DraftStore with the same partitioning and queue
 * semantics — the test seam for clients, plus a fallback shape for
 * environments without IndexedDB in unit tests.
 */
export function createMemoryDraftStore(): DraftStore & {
  records: Map<string, DraftStoreRecord>;
} {
  const records = new Map<string, DraftStoreRecord>();
  const queues = new Map<string, Promise<void>>();
  function enqueue<T>(queueKey: string, op: () => Promise<T>): Promise<T> {
    const chained = (queues.get(queueKey) ?? Promise.resolve()).then(op);
    const tail = chained.then(
      () => undefined,
      () => undefined,
    );
    queues.set(queueKey, tail);
    void tail.then(() => {
      if (queues.get(queueKey) === tail) queues.delete(queueKey);
    });
    return chained;
  }
  const keyFor = (hash: string, draftKey: string) => `${hash}:${draftKey}`;
  return {
    records,
    async getDrafts(accountHash) {
      return [...records.entries()]
        .filter(([, record]) => record.accountHash === accountHash)
        .sort((a, b) => a[1].draft.updatedAt.localeCompare(b[1].draft.updatedAt))
        .map(([, record]) => record.draft);
    },
    saveDraft(accountHash, draft) {
      const draftKey = draftKeyString(draftKeyOf(draft));
      return enqueue(keyFor(accountHash, draftKey), async () => {
        records.set(keyFor(accountHash, draftKey), { accountHash, draft });
      });
    },
    discardDraft(accountHash, key) {
      const draftKey = draftKeyString(key);
      return enqueue(keyFor(accountHash, draftKey), async () => {
        records.delete(keyFor(accountHash, draftKey));
      });
    },
    transferSignedOutDraft(key, accountHash) {
      const draftKey = draftKeyString(key);
      return enqueue(keyFor(SIGNED_OUT_PARTITION, draftKey), async () => {
        const source = keyFor(SIGNED_OUT_PARTITION, draftKey);
        const record = records.get(source);
        if (!record) return;
        records.set(keyFor(accountHash, draftKey), {
          accountHash,
          draft: record.draft,
        });
        records.delete(source);
      });
    },
    async wipeExcept(accountHash, preserve) {
      const keep = new Set([accountHash, ...(preserve ?? [])]);
      for (const key of [...records.keys()]) {
        const hash = key.slice(0, key.indexOf(":"));
        if (!keep.has(hash)) records.delete(key);
      }
    },
  };
}
