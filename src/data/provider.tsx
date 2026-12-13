"use client";

import {
  createContext,
  use,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ClientState, Notification, Thread, WriterProfile } from "@/domain/types";
import type { FeedCard } from "@/domain/types";
import type { SignInGateContextValue, StitchedClient } from "./client";
import type { ClientMode } from "./client-mode";
import type { FeedKind } from "./feed-card";

export type { SignInGateContextValue };
export type { ClientMode };

const ClientContext = createContext<StitchedClient | null>(null);

// The server-decided client mode (14b binding A): surfaces that only
// exist against the real backend (the HTTP auth dialog, /me
// timezone + session controls) read it here. Defaults to "sim" so
// isolated component mounts keep the simulator-era behaviour.
const ModeContext = createContext<ClientMode>("sim");

// The visitor's country from the server-read
// `x-vercel-ip-country` header (W13): the root layout resolves
// it inside its existing Suspense'd per-request hole and passes
// it down here, so the claim dialog can present the weekly
// default for the right region without a client fetch. Null
// when no header arrived (sim/local/tests) — the dialog then
// falls back to the browser timezone.
const SignupCountryContext = createContext<string | null>(null);

export function StitchedProvider({
  client,
  mode = "sim",
  signupCountry = null,
  children,
}: {
  client: StitchedClient;
  mode?: ClientMode;
  signupCountry?: string | null;
  children: ReactNode;
}) {
  return (
    <ClientContext value={client}>
      <ModeContext value={mode}>
        <SignupCountryContext value={signupCountry}>
          <SignInGateProvider>{children}</SignInGateProvider>
        </SignupCountryContext>
      </ModeContext>
    </ClientContext>
  );
}

export function useClientMode(): ClientMode {
  return useContext(ModeContext);
}

/** The server-resolved signup country code, or null when unknown (W13). */
export function useSignupCountry(): string | null {
  return useContext(SignupCountryContext);
}

export function useClient(): StitchedClient {
  const client = use(ClientContext);
  if (!client) throw new Error("useClient outside StitchedProvider");
  return client;
}

export function useStitched<T>(select: (state: ClientState) => T): T {
  const client = useClient();
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getServerSnapshot);
  return select(state);
}

// ---------------------------------------------------------------------------
// Sign-in gate (E24, D-17): 14b's auth dialog registers its opener on
// mount; with no opener registered, requestSignIn resolves "abandoned".

const abandonedGate: SignInGateContextValue = {
  requestSignIn: () => Promise.resolve("abandoned"),
  registerSignInOpener: () => {},
};

export const SignInGateContext = createContext<SignInGateContextValue>(abandonedGate);

export function SignInGateProvider({
  children,
  value: injected,
}: {
  children: ReactNode;
  /** Test seam: an injected gate value overrides the mounted one. */
  value?: SignInGateContextValue;
}) {
  const openerRef = useRef<((note?: string) => Promise<"claimed" | "abandoned">) | null>(null);
  const created = useMemo<SignInGateContextValue>(
    () => ({
      requestSignIn: async (note?: string) => {
        const opener = openerRef.current;
        if (opener === null) return "abandoned";
        return opener(note);
      },
      registerSignInOpener: (opener) => {
        openerRef.current = opener;
      },
    }),
    [],
  );
  return <SignInGateContext.Provider value={injected ?? created}>{children}</SignInGateContext.Provider>;
}

export function useSignInGate(): SignInGateContextValue {
  return useContext(SignInGateContext);
}

// ---------------------------------------------------------------------------
// Paged hooks (D-14): per-surface loading states over the client's
// paged read methods. State resets when the account identity changes
// so one writer's pages are never served to the next (S17).

export type PagedStatus = "loading" | "ready" | "error";

export type FeedPageHook = {
  status: PagedStatus;
  cards: FeedCard[];
  nextCursor: string | null;
  loadMore: () => Promise<void>;
  retry: () => Promise<void>;
};

export type ThreadHook = {
  status: PagedStatus | "not-found";
  thread: Thread | null;
};

export type ProfilePageHook = {
  status: PagedStatus;
  profile: WriterProfile | null;
  nextCursor: string | null;
  loadMore: () => Promise<void>;
};

export type NotificationsPageHook = {
  status: PagedStatus;
  rows: Notification[];
  nextCursor: string | null;
  loadMore: () => Promise<void>;
};

function useAccountKey(): string {
  const meId = useStitched((state) => state.me?.id ?? null);
  return meId ?? "signed-out";
}

export function useFeedPage(kind: FeedKind, excludeThreadIds?: readonly string[]): FeedPageHook {
  const client = useClient();
  const accountKey = useAccountKey();
  // First-page exclusion (U6): the picks above the feed are known after
  // the first render in paged mode, so the latest set rides in a ref
  // and only first-page loads (initial + retry) carry it.
  const excludeRef = useRef<readonly string[] | undefined>(excludeThreadIds);
  useEffect(() => {
    excludeRef.current = excludeThreadIds;
  }, [excludeThreadIds]);
  const [state, setState] = useState<{
    status: PagedStatus;
    cards: FeedCard[];
    nextCursor: string | null;
    key: string;
  }>({ status: "loading", cards: [], nextCursor: null, key: "" });
  const loadSeqRef = useRef(0);

  const load = useCallback(
    async (cursor: string | undefined, append: boolean, seq: number) => {
      try {
        const exclude =
          cursor === undefined && excludeRef.current !== undefined && excludeRef.current.length > 0
            ? [...excludeRef.current]
            : undefined;
        const page = await client.fetchFeedPage(kind, cursor, { excludeThreadIds: exclude });
        if (loadSeqRef.current !== seq) return;
        setState((prev) => ({
          status: "ready",
          cards: append ? [...prev.cards, ...page.cards] : page.cards,
          nextCursor: page.nextCursor,
          key: `${accountKey}:${kind}`,
        }));
      } catch {
        if (loadSeqRef.current !== seq) return;
        setState((prev) => ({
          ...prev,
          status: "error",
          key: `${accountKey}:${kind}`,
        }));
      }
    },
    [client, kind, accountKey],
  );

  useEffect(() => {
    const seq = (loadSeqRef.current += 1);
    void (async () => {
      await load(undefined, false, seq);
    })();
  }, [load, accountKey, kind]);

  const loadMore = useCallback(async () => {
    if (state.nextCursor === null || state.status === "loading") return;
    const seq = (loadSeqRef.current += 1);
    await load(state.nextCursor, true, seq);
  }, [load, state.nextCursor, state.status]);

  const retry = useCallback(async () => {
    if (state.status === "loading") return;
    const seq = (loadSeqRef.current += 1);
    await load(undefined, false, seq);
  }, [load, state.status]);

  const stale = state.key !== `${accountKey}:${kind}`;
  return {
    status: stale ? "loading" : state.status,
    cards: stale ? [] : state.cards,
    nextCursor: stale ? null : state.nextCursor,
    loadMore,
    retry,
  };
}

export function useThread(id: string): ThreadHook {
  const client = useClient();
  const accountKey = useAccountKey();
  const [state, setState] = useState<{
    status: PagedStatus | "not-found";
    thread: Thread | null;
    key: string;
  }>({ status: "loading", thread: null, key: "" });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const thread = await client.fetchThread(id);
        if (cancelled) return;
        setState(
          thread === null
            ? { status: "not-found", thread: null, key: `${accountKey}:${id}` }
            : { status: "ready", thread, key: `${accountKey}:${id}` },
        );
      } catch {
        if (cancelled) return;
        setState({ status: "error", thread: null, key: `${accountKey}:${id}` });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, id, accountKey]);

  if (state.key !== `${accountKey}:${id}`) {
    return { status: "loading", thread: null };
  }
  return { status: state.status, thread: state.thread };
}

export function useProfilePage(penName: string): ProfilePageHook {
  const client = useClient();
  const accountKey = useAccountKey();
  const [state, setState] = useState<{
    status: PagedStatus;
    profile: WriterProfile | null;
    nextCursor: string | null;
    key: string;
  }>({ status: "loading", profile: null, nextCursor: null, key: "" });
  const seqRef = useRef(0);

  const load = useCallback(
    async (cursor: string | undefined, append: boolean, seq: number) => {
      try {
        const page = await client.fetchProfilePage(penName, cursor);
        if (seqRef.current !== seq) return;
        setState((prev) => ({
          status: "ready",
          profile:
            page.profile === null
              ? null
              : append && prev.profile !== null
                ? { ...page.profile, threads: [...prev.profile.threads, ...page.profile.threads] }
                : page.profile,
          nextCursor: page.nextCursor,
          key: `${accountKey}:${penName}`,
        }));
      } catch {
        if (seqRef.current !== seq) return;
        setState((prev) => ({ ...prev, status: "error", key: `${accountKey}:${penName}` }));
      }
    },
    [client, penName, accountKey],
  );

  useEffect(() => {
    // No pen name, no fetch (perf-nav /me waterfall): /me passes ""
    // while signed out, and the read used to fire a wasted request
    // for it on every visit. The settled empty profile is derived
    // in the return below instead.
    if (penName === "") {
      return;
    }
    const seq = (seqRef.current += 1);
    void (async () => {
      await load(undefined, false, seq);
    })();
  }, [load, accountKey, penName]);

  const loadMore = useCallback(async () => {
    if (state.nextCursor === null || state.status === "loading") return;
    const seq = (seqRef.current += 1);
    await load(state.nextCursor, true, seq);
  }, [load, state.nextCursor, state.status]);

  if (penName === "") {
    return { status: "ready", profile: null, nextCursor: null, loadMore };
  }
  const stale = state.key !== `${accountKey}:${penName}`;
  return {
    status: stale ? "loading" : state.status,
    profile: stale ? null : state.profile,
    nextCursor: stale ? null : state.nextCursor,
    loadMore,
  };
}

export function useNotificationsPage(): NotificationsPageHook {
  const client = useClient();
  const accountKey = useAccountKey();
  // Facade notifications carry poll patches; fetched history pages
  // append below them without repeats.
  const facadeNotifications = useStitched((state) => state.notifications);
  const [state, setState] = useState<{
    status: PagedStatus;
    older: Notification[];
    nextCursor: string | null;
    key: string;
  }>({ status: "loading", older: [], nextCursor: null, key: "" });
  const seqRef = useRef(0);

  const load = useCallback(
    async (cursor: string | undefined, append: boolean, seq: number) => {
      try {
        const page = await client.fetchNotificationsPage(cursor);
        if (seqRef.current !== seq) return;
        setState((prev) => ({
          status: "ready",
          older: append ? [...prev.older, ...page.notifications] : page.notifications,
          nextCursor: page.nextCursor,
          key: accountKey,
        }));
      } catch {
        if (seqRef.current !== seq) return;
        setState((prev) => ({ ...prev, status: "error", key: accountKey }));
      }
    },
    [client, accountKey],
  );

  useEffect(() => {
    const seq = (seqRef.current += 1);
    void (async () => {
      await load(undefined, false, seq);
    })();
  }, [load, accountKey]);

  const loadMore = useCallback(async () => {
    if (state.nextCursor === null || state.status === "loading") return;
    const seq = (seqRef.current += 1);
    await load(state.nextCursor, true, seq);
  }, [load, state.nextCursor, state.status]);

  const stale = state.key !== accountKey;
  const seen = new Set<string>();
  const rows: Notification[] = [];
  for (const notification of [...facadeNotifications, ...(stale ? [] : state.older)]) {
    if (!seen.has(notification.id)) {
      seen.add(notification.id);
      rows.push(notification);
    }
  }
  return {
    status: stale ? "loading" : state.status,
    rows,
    nextCursor: stale ? null : state.nextCursor,
    loadMore,
  };
}
