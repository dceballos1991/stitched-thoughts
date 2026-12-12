import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Draft } from "@/domain/types";
import {
  accountHashFor,
  createDraftStore,
  draftKeyString,
  type DraftStore,
} from "./draft-store";

const ACCOUNT_A = "writer-a-id";
const ACCOUNT_B = "writer-b-id";

function stitchDraft(text: string, threadId = "thread-1", updatedAt = "2026-06-10T12:00:00.000Z"): Draft {
  return { kind: "stitch", threadId, text, signature: null, updatedAt };
}

function deleteDb(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase("st-drafts");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

async function allKeys(): Promise<string[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("st-drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction("drafts", "readonly");
      const request = tx.objectStore("drafts").getAllKeys();
      request.onsuccess = () => resolve(request.result as string[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

describe("draft store (IndexedDB)", () => {
  let store: DraftStore;
  let hashA = "";
  let hashB = "";

  beforeEach(async () => {
    await deleteDb();
    store = createDraftStore();
    hashA = await accountHashFor(ACCOUNT_A);
    hashB = await accountHashFor(ACCOUNT_B);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await deleteDb();
  });

  it("orders writes per DraftKey queue (last write wins)", async () => {
    const first = store.saveDraft(hashA, stitchDraft("first words"));
    const discard = store.discardDraft(hashA, { kind: "stitch", threadId: "thread-1" });
    const second = store.saveDraft(hashA, stitchDraft("second words"));
    await Promise.all([first, discard, second]);
    expect(await store.getDrafts(hashA)).toEqual([
      expect.objectContaining({ text: "second words" }),
    ]);
    await store.discardDraft(hashA, { kind: "stitch", threadId: "thread-1" });
    expect(await store.getDrafts(hashA)).toEqual([]);
  });

  it("quota failure rejects and fires toast callback", async () => {
    const onSaveFailure = vi.fn();
    const failing = createDraftStore({ onSaveFailure });
    const putSpy = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });
    try {
      await expect(
        failing.saveDraft(hashA, stitchDraft("resting words")),
      ).rejects.toThrow("QuotaExceededError");
    } finally {
      putSpy.mockRestore();
    }
    expect(onSaveFailure).toHaveBeenCalledTimes(1);
    expect(await store.getDrafts(hashA)).toEqual([]);
  });

  it("keys drafts by account hash never pen name", async () => {
    await store.saveDraft(hashA, stitchDraft("hello"));
    const keys = await allKeys();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toBe(`${hashA}:${draftKeyString({ kind: "stitch", threadId: "thread-1" })}`);
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(keys[0]).not.toContain(ACCOUNT_A);
    expect(await accountHashFor(null)).toBe("signed-out");
  });

  it("wipeExcept removes previous account drafts and keeps own", async () => {
    await store.saveDraft(hashA, stitchDraft("a words", "thread-a"));
    await store.saveDraft(hashB, stitchDraft("b words", "thread-b"));
    await store.saveDraft(await accountHashFor(null), stitchDraft("out words", "thread-out"));
    await store.wipeExcept(hashB);
    expect(await store.getDrafts(hashA)).toEqual([]);
    expect(await store.getDrafts(await accountHashFor(null))).toEqual([]);
    expect(await store.getDrafts(hashB)).toHaveLength(1);
    const keys = await allKeys();
    expect(keys.every((key) => key.startsWith(`${hashB}:`))).toBe(true);
  });

  it("transferSignedOutDraft moves only the named draft, once", async () => {
    const signedOut = await accountHashFor(null);
    await store.saveDraft(signedOut, stitchDraft("trial words"));
    await store.saveDraft(signedOut, stitchDraft("other words", "thread-2"));
    await store.transferSignedOutDraft({ kind: "stitch", threadId: "thread-1" }, hashA);
    expect(await store.getDrafts(signedOut)).toEqual([
      expect.objectContaining({ text: "other words" }),
    ]);
    expect(await store.getDrafts(hashA)).toEqual([
      expect.objectContaining({ text: "trial words" }),
    ]);
    // A second transfer finds no source and changes nothing.
    await store.transferSignedOutDraft({ kind: "stitch", threadId: "thread-1" }, hashA);
    expect(await store.getDrafts(hashA)).toHaveLength(1);
  });

  it("getDrafts returns drafts newest last", async () => {
    await store.saveDraft(
      hashA,
      stitchDraft("older", "thread-1", "2026-06-10T11:00:00.000Z"),
    );
    await store.saveDraft(
      hashA,
      stitchDraft("newer", "thread-2", "2026-06-10T13:00:00.000Z"),
    );
    const drafts = await store.getDrafts(hashA);
    expect(drafts.map((draft) => draft.text)).toEqual(["older", "newer"]);
  });
});
