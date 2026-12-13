// The real StitchedClient (plan 14a, D-09/D-13/D-14/D-19/D-34/D-38):
// reads go through plan 06/07's Server Actions in
// `@/data/read-actions`, mutations through plan 05's
// `@/data/actions`, hand marks through plan 11's actions, and the
// bell through plan 08's `GET /api/poll` cursor. The strand
// collision (plan 19) crosses the action wire as a discriminated
// result; this transport converts its failure arm back into the
// thrown StitchedError with payload. The facade
// (`ClientState`) is retained only for the surfaces D-09 keeps
// (me, notifications, drafts, thread cache); feeds, profiles and
// search stay paged projections and never enter `snapshot.threads`.
// No store ever carries owner/rank/live-count keys (R9/P2/P4/P9).
import type { PrivateStats, StitchedClient, SignInGateContextValue } from "./client";
import { StitchedError, errorCode, type StitchedErrorCode } from "./errors";
import type {
  ClientState,
  Draft,
  DraftKey,
  EmailPreferences,
  HandMark,
  InviteCandidate,
  Me,
  MyStats,
  Notification,
  PublicStats,
  SearchQuery,
  SearchResults,
  SignupLetters,
  Stitch,
  Thread,
  YourMoveHead,
} from "@/domain/types";
import type { FeedCard, FeedKind, FeedPage, ProfilePage } from "./feed-card";
import {
  accountHashFor,
  createDraftStore,
  draftKeyOf,
  SIGNED_OUT_PARTITION,
  type DraftStore,
} from "./draft-store";
import * as readActions from "./read-actions";
import * as mutationActions from "./actions";
import * as handmarkActions from "@/lib/handmarks/actions";
import * as claimActions from "@/lib/auth/claim-action";
import * as sessionActions from "@/lib/auth/sessions";
import type { PollResponse } from "@/lib/notifications/poll-service";
import { DEFAULT_EMAIL_PREFERENCES, deriveStrands } from "@/domain/rules";

export type { SignInGateContextValue };

type BellRowShape = PollResponse["notifications"][number];

const KNOWN_CODES: ReadonlySet<string> = new Set<string>([
  "signed-out", "knotted", "twice-in-row", "max-per-hand", "no-words",
  "strand-limit", "continuation-limit",
  "empty", "too-long", "thread-full", "title-too-long",
  "invalid-pen-name", "invalid-tags", "not-found", "not-allowed",
  "rate-limited", "offline", "invalid-hand-mark",
  // AI moderation (plan 20, D-53): codes pass through by code, never message.
  "not-a-stitch", "second-read", "unknown",
  "rate-limited", "offline", "invalid-hand-mark", "thread-moved", "unknown",
]);

/**
 * Error mapping (D-13): a StitchedError passes its code through
 * (including `invalid-hand-mark`); HTTP 429 -> `rate-limited`; a
 * network/fetch throw -> `offline`; anything else -> `unknown`.
 * The thrown message is never surfaced.
 */
export function mapTransportError(error: unknown): StitchedError {
  if (error instanceof StitchedError) return error;
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 429) return new StitchedError("rate-limited");
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && KNOWN_CODES.has(code)) {
    // Strands (plan 19): a `thread-moved` verdict carries its unseen
    // stitches when the error object does. Over the real Server
    // Action wire the payload arrives as data and the default
    // transport re-attaches it (see defaultHttpTransport); the
    // sim-backed arm throws it directly. Either way the client sees
    // one StitchedError with the payload.
    const newStitches = (error as { newStitches?: unknown } | null)?.newStitches;
    if (code === "thread-moved" && Array.isArray(newStitches)) {
      return new StitchedError("thread-moved", code, {
        newStitches: newStitches as Stitch[],
      });
    }
    return new StitchedError(code as StitchedErrorCode);
  }
  const message = error instanceof Error ? error.message : "";
  if (KNOWN_CODES.has(message)) {
    return new StitchedError(message as StitchedErrorCode);
  }
  if (error instanceof TypeError) return new StitchedError("offline");
  return new StitchedError("unknown");
}

function bellRowToNotification(row: BellRowShape): Notification {
  return {
    id: row.id,
    kind: row.kind,
    threadId: row.threadId,
    penName: row.actorPenName,
    ...(row.kind === "stitched" && row.stitchId !== null
      ? { stitchId: row.stitchId }
      : {}),
    stitchLead: row.stitchLead,
    colorSeq: row.colorSeq,
    moderationCategory: row.moderationCategory ?? null,
    createdAt: row.createdAt,
    read: row.read,
  };
}

/** Client-safe poll fetch (plan 08 wire shape): same-origin GET. */
async function fetchPollOnce(
  cursor: string | null,
  limit = 50,
  fetchFn: typeof fetch = fetch,
): Promise<PollResponse> {
  const params = new URLSearchParams();
  if (cursor !== null) params.set("cursor", cursor);
  params.set("limit", String(Math.min(100, Math.max(1, Math.trunc(limit) || 50))));
  let response: Response;
  try {
    response = await fetchFn(`/api/poll?${params.toString()}`, {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
  } catch {
    throw new StitchedError("offline");
  }
  if (response.status === 429) throw new StitchedError("rate-limited");
  if (!response.ok) throw new StitchedError("offline");
  const data = (await response.json()) as Partial<PollResponse>;
  if (
    data === null ||
    typeof data !== "object" ||
    !Array.isArray(data.notifications) ||
    !Array.isArray(data.yourMove)
  ) {
    throw new StitchedError("offline");
  }
  return {
    cursor: data.cursor ?? null,
    nextCursor: data.nextCursor ?? null,
    notifications: data.notifications,
    yourMove: data.yourMove,
    unreadCount: data.unreadCount ?? 0,
  };
}

async function fetchRequestMagicLink(input: {
  email: string;
  turnstileToken: string;
}): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: input.email,
        callbackURL: "/",
        metadata: { turnstileToken: input.turnstileToken },
      }),
    });
  } catch {
    throw new StitchedError("offline");
  }
  if (response.status === 429) throw new StitchedError("rate-limited");
  if (!response.ok) throw new StitchedError("offline");
}

async function fetchSignOut(): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/auth/sign-out", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
  } catch {
    throw new StitchedError("offline");
  }
  if (response.status === 429) throw new StitchedError("rate-limited");
  if (!response.ok) throw new StitchedError("offline");
}

/** The transport seam: real Server Actions by default, fakes in tests. */
export type HttpTransport = {
  fetchFeedPage(kind: FeedKind, cursor?: string, opts?: { excludeThreadIds?: string[] }): Promise<FeedPage>;
  fetchThread(id: string): Promise<Thread | null>;
  fetchProfilePage(penName: string, cursor?: string): Promise<ProfilePage>;
  /** Optional: transports predating the D-51 lookup may omit it. */
  fetchHandMarksByIds?(markIds: string[]): Promise<HandMark[]>;
  getInviteCandidates(threadId: string): Promise<InviteCandidate[]>;
  fetchSeed(lang?: string): Promise<{ word: string; gloss: string | null }>;
  fetchSentInvites(): Promise<{ threadId: string; penName: string }[]>;
  /** Optional: transports predating the 14b /me surface may omit it. */
  fetchMyAnonymousThreads?(): Promise<Thread[]>;
  getMyStats(): Promise<MyStats>;
  /** Optional: transports predating the wave-2 /me record may omit it. */
  getPrivateStats?(): Promise<PrivateStats>;
  getMeState(): Promise<{ me: Me; sentInvites: { threadId: string; penName: string }[] } | null>;
  search(query: SearchQuery): Promise<SearchResults>;
  suggestTags(prefix: string): Promise<string[]>;
  openThread(input: Parameters<typeof mutationActions.openThread>[0]): Promise<Thread>;
  addStitch(input: { threadId: string; text: string; signature: Stitch["signature"]; clientMutationId: string; afterStitchId?: string | null; startStrand?: boolean }): Promise<Stitch>;
  /** Optional: transports predating the plan-20 second read may omit it. */
  requestSecondRead?(input: { text: string; threadId: string }): Promise<void>;
  /** Optional: transports predating plan 21 may omit these. */
  getEmailPreferences?(): Promise<EmailPreferences>;
  setEmailPreferences?(prefs: EmailPreferences): Promise<EmailPreferences>;
  knot(threadId: string, endStitchId?: string): Promise<void>;
  invite(input: { threadId: string; penName: string }): Promise<void>;
  toggleKeep(threadId: string): Promise<void>;
  toggleFollow(penName: string): Promise<void>;
  block(input: { threadId: string; hand: string }): Promise<void>;
  report(stitchId: string): Promise<void>;
  markNotificationsRead(): Promise<void>;
  markThreadRead(threadId: string): Promise<void>;
  setReadLanguages(langs: string[]): Promise<void>;
  setHandMark(mark: { width: number; height: number; strokes: number[][] } | null): Promise<void>;
  /** Optional: transports predating the wave-8 profile note may omit it. */
  setProfileNote?(note: string | null): Promise<void>;
  claimPenName(input: {
    penName: string;
    timezone: string;
    readLanguages: string[];
    acceptTerms: true;
    ageAttestation: true;
    turnstileToken: string;
    letters?: SignupLetters;
    region?: {
      defaultChecked: boolean;
      regionBasis: "ip" | "timezone" | "unknown";
    };
  }): Promise<void>;
  checkPenNameAvailability(penName: string, turnstileToken: string): Promise<{ available: boolean }>;
  requestMagicLink(input: { email: string; turnstileToken: string }): Promise<void>;
  signOut(): Promise<void>;
  signOutEverywhere(): Promise<void>;
  pollOnce(cursor: string | null, limit?: number): Promise<PollResponse>;
};

export function defaultHttpTransport(): HttpTransport {
  return {
    fetchFeedPage: (kind, cursor) => readActions.fetchFeedPage(kind, cursor),
    fetchThread: (id) => readActions.fetchThread(id),
    fetchProfilePage: (penName, cursor) => readActions.fetchProfilePage(penName, cursor),
    fetchHandMarksByIds: (markIds) => readActions.fetchHandMarksByIds(markIds),
    getInviteCandidates: (threadId) => readActions.getInviteCandidates(threadId),
    fetchSeed: (lang) => readActions.fetchSeed(lang),
    fetchSentInvites: () => readActions.fetchSentInvites(),
    fetchMyAnonymousThreads: () => readActions.fetchMyAnonymousThreads(),
    getMyStats: () => readActions.getMyStats(),
    getPrivateStats: () => readActions.getPrivateStats(),
    getMeState: () => readActions.getMeState(),
    search: (query) => readActions.search(query),
    suggestTags: (prefix) => readActions.suggestTags(prefix),
    openThread: (input) => mutationActions.openThread(input),
    // Strands wire (plan 19): the action returns thread-moved as data
    // (thrown payloads do not cross Server Actions); convert the
    // failure arm back into the thrown StitchedError the client
    // contract carries, payload attached.
    addStitch: async (input) => {
      const result = await mutationActions.addStitch(input);
      if (!result.ok) {
        throw new StitchedError("thread-moved", "thread-moved", {
          newStitches: result.newStitches,
        });
      }
      return result.stitch;
    },
    requestSecondRead: (input) => mutationActions.requestSecondRead(input),
    getEmailPreferences: () => mutationActions.getEmailPreferences(),
    setEmailPreferences: (prefs) => mutationActions.setEmailPreferences(prefs),
    knot: (threadId, endStitchId) => mutationActions.knot(threadId, endStitchId),
    invite: (input) => mutationActions.invite(input),
    toggleKeep: (threadId) => mutationActions.toggleKeep(threadId),
    toggleFollow: (penName) => mutationActions.toggleFollow(penName),
    block: (input) => mutationActions.block(input),
    report: (stitchId) => mutationActions.report(stitchId),
    markNotificationsRead: () => mutationActions.markNotificationsRead(),
    markThreadRead: (threadId) => mutationActions.markThreadRead(threadId),
    setReadLanguages: (langs) => mutationActions.setReadLanguages(langs),
    setHandMark: (mark) => handmarkActions.setHandMark(mark),
    setProfileNote: (note) => mutationActions.setProfileNote(note),
    claimPenName: (input) => claimActions.claimPenName(input),
    checkPenNameAvailability: (penName, token) =>
      claimActions.checkPenNameAvailability(penName, token),
    requestMagicLink: (input) => fetchRequestMagicLink(input),
    signOut: () => fetchSignOut(),
    signOutEverywhere: async () => {
      await sessionActions.signOutEverywhere();
    },
    pollOnce: (cursor, limit) => fetchPollOnce(cursor, limit),
  };
}

export type HttpClientDeps = {
  transport?: HttpTransport;
  draftStore?: DraftStore;
  /** Fired when a draft write rejects (in addition to the rejection). */
  onDraftSaveFailure?: () => void;
  /** Defaults to true; the app provider starts after its mode probe. */
  autoStart?: boolean;
  /**
   * Hold transport-backed calls until start() or dispose() settles
   * the start gate (ui1 bug 4b). Only the app provider's pre-mode
   * shell opts in: there, a read fired on mount must not reach the
   * HTTP transport before the mode decision lands. Direct mounts
   * (tests, conformance arms) keep the immediate behaviour.
   */
  gateUntilStart?: boolean;
  now?: () => Date;
};

export type ClientSurface = "me" | "threads" | "notifications" | "drafts" | "feed" | "profile";

export type HttpStitchedClient = StitchedClient & {
  start(): Promise<void>;
  dispose(): void;
  subscribeSurface(surface: ClientSurface, listener: () => void): () => void;
  /** Per-profile frozen stats, one entry per profile fetched (P2/F7). */
  publicStatsByPenName: Map<string, PublicStats>;
  getPublicStats(penName: string): Promise<PublicStats | null>;
  getYourMoveHeads(): YourMoveHead[];
  getUnreadCount(): number;
  accountHash(): string;
};

const MAX_NOTIFICATIONS = 100;
const POLL_OK_MS = 30_000;
const POLL_FAIL_MS = 60_000;
const READ_LANGS_KEY = "st-read-languages";

function sortThreads(threads: Thread[]): Thread[] {
  return [...threads].sort((a, b) =>
    a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt),
  );
}

function sortNotifications(notifications: Notification[]): Notification[] {
  return [...notifications].sort((a, b) =>
    a.createdAt === b.createdAt ? b.id.localeCompare(a.id) : b.createdAt.localeCompare(a.createdAt),
  );
}

function isEmptyDraft(draft: Draft): boolean {
  if (draft.text.trim() !== "") return false;
  if (draft.kind === "stitch") return draft.signature === null;
  return (
    draft.signature === null &&
    draft.title.trim() === "" &&
    draft.form === "fragment" &&
    (draft.tags ?? []).length === 0 &&
    (draft.lang ?? null) === null &&
    (draft.tagInput ?? "") === ""
  );
}

export function makeHttpClient(deps: HttpClientDeps = {}): HttpStitchedClient {
  const transport = deps.transport ?? defaultHttpTransport();
  const store: DraftStore =
    deps.draftStore ??
    createDraftStore({ onSaveFailure: deps.onDraftSaveFailure });
  const now = deps.now ?? (() => new Date());

  let disposed = false;
  let started = false;
  let ready = false;
  let me: Me | null = null;
  let currentHash: string = SIGNED_OUT_PARTITION;
  let identityEpoch = 0;
  let sentInvites: { threadId: string; penName: string }[] | undefined;
  let seed = "";
  let seedGloss: string | null = null;
  let drafts: Draft[] = [];
  let signedOutReadLanguages: string[] = loadSignedOutReadLanguages();
  let snapshot: ClientState;
  let yourMoveHeads: YourMoveHead[] = [];
  let unreadCount = 0;

  /*
   * The start gate (ui1 bug 4b): the app provider mounts this client as
   * an inert shell before the real mode is known, and screens fire
   * their first reads on mount. Until start() runs (http mode) or
   * dispose() settles the gate (sim mode, where the simulator takes
   * over), no transport call may fire — in sim mode that meant HTTP
   * read actions 500ing against a backend that was never configured.
   * Only that shell opts in (`gateUntilStart`); direct mounts proceed
   * immediately, and a disposed-before-start client never fires.
   * Reads arriving while gated settle without touching the transport:
   * pages resolve empty and the real client re-runs their loads.
   */
  let settleGate: () => void = () => {};
  const gatePromise = new Promise<void>((resolve) => {
    settleGate = resolve;
  });
  let gateSettled = false;
  function settleStartGate(): void {
    if (!gateSettled) {
      gateSettled = true;
      settleGate();
    }
  }
  async function transportReady(): Promise<boolean> {
    if (deps.gateUntilStart === true && !gateSettled) {
      await gatePromise;
      return started && !disposed;
    }
    return !(disposed && !started);
  }

  const threadCache = new Map<string, Thread>();
  const notificationById = new Map<string, Notification>();
  const feedCache = new Map<string, FeedPage>();
  const profileCache = new Map<string, ProfilePage>();
  const inviteCandidateCache = new Map<string, InviteCandidate[]>();
  const publicStatsByPenName = new Map<string, PublicStats>();
  // Search caches (perf item 2): per-viewer, because results are
  // reader-filtered server-side (languages, blocks). Exact-query
  // keys make backspace/overshoot corrections instant; failures
  // are never cached. Wiped with the other private caches on
  // identity change (wipeCaches) and whenever the reader's
  // languages/blocks change under the same identity (applyMe).
  const SEARCH_CACHE_MAX = 50;
  const searchCache = new Map<string, SearchResults>();
  const searchInFlight = new Map<string, Promise<SearchResults>>();
  const suggestTagsCache = new Map<string, string[]>();
  const suggestTagsInFlight = new Map<string, Promise<string[]>>();

  function searchCacheKey(query: SearchQuery): string {
    return `${query.q}|${query.allLanguages === true ? 1 : 0}|${query.scope ?? ""}|${query.limit ?? ""}`;
  }
  function putBounded<V>(map: Map<string, V>, key: string, value: V): void {
    map.delete(key);
    map.set(key, value);
    while (map.size > SEARCH_CACHE_MAX) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }
  function wipeSearchCaches(): void {
    searchCache.clear();
    searchInFlight.clear();
    suggestTagsCache.clear();
    suggestTagsInFlight.clear();
  }
  function readerKey(who: Me | null): string {
    return JSON.stringify([
      who?.readLanguages ?? [],
      (who?.blockedHands ?? []).map((entry) => `${entry.threadId}:${entry.hand}`).sort(),
    ]);
  }
  // My lifecycle email preferences (plan 21): per-viewer cache,
  // wiped with the other private caches on identity change.
  let emailPreferencesCache: EmailPreferences | null = null;
  // Public hand marks are viewer-independent (D-51): cached across
  // identities, unlike the per-viewer caches wipeCaches clears. A
  // cleared/hidden mark stops resolving server-side; memoized
  // copies stay renderable only until the next page fetch.
  const handMarkById = new Map<string, HandMark>();

  const listeners = new Set<() => void>();
  const surfaceListeners: Record<ClientSurface, Set<() => void>> = {
    me: new Set(),
    threads: new Set(),
    notifications: new Set(),
    drafts: new Set(),
    feed: new Set(),
    profile: new Set(),
  };

  function loadSignedOutReadLanguages(): string[] {
    try {
      const raw = globalThis.localStorage?.getItem(READ_LANGS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === "string")
        : [];
    } catch {
      return [];
    }
  }

  function persistSignedOutReadLanguages(langs: string[]): void {
    try {
      globalThis.localStorage?.setItem(READ_LANGS_KEY, JSON.stringify(langs));
    } catch {
      /* storage unavailable: the preference applies for this visit */
    }
  }

  // Fixed until the first client-side notify: the initial snapshot
  // is also the server snapshot, and `new Date()` during prerender
  // is a Cache Components blocking error.
  let snapshotNow = "1970-01-01T00:00:00.000Z";

  function buildSnapshot(): ClientState {
    return {
      ready,
      me,
      threads: sortThreads([...threadCache.values()]),
      notifications: sortNotifications([...notificationById.values()]),
      ...(sentInvites !== undefined ? { sentInvites } : {}),
      seed,
      seedGloss,
      drafts: [...drafts],
      emailPreferences: me === null ? null : emailPreferencesCache,
      now: snapshotNow,
      readLanguages: me?.readLanguages ?? signedOutReadLanguages,
    };
  }

  function rebuild(): void {
    snapshotNow = now().toISOString();
    snapshot = buildSnapshot();
  }

  function notify(surfaces: ClientSurface[]): void {
    rebuild();
    for (const surface of surfaces) {
      for (const listener of [...surfaceListeners[surface]]) listener();
    }
    for (const listener of [...listeners]) listener();
  }

  snapshot = buildSnapshot();

  async function loadDraftsFor(hash: string): Promise<void> {
    try {
      drafts = await store.getDrafts(hash);
    } catch {
      drafts = [];
    }
  }

  function wipeCaches(): void {
    threadCache.clear();
    notificationById.clear();
    feedCache.clear();
    profileCache.clear();
    inviteCandidateCache.clear();
    publicStatsByPenName.clear();
    wipeSearchCaches();
    emailPreferencesCache = null;
    yourMoveHeads = [];
    unreadCount = 0;
  }

  /**
   * Apply a fresh me (or null). An identity change wipes every
   * private cache and every draft partition except the new
   * account's own — with one exception (gate resume): a
   * signed-out -> claimed transition preserves the signed-out
   * partition so plan 15's gate can transfer the resting trial
   * draft via draftStore.transferSignedOutDraft.
   */
  async function applyMe(
    nextMe: Me | null,
    nextSentInvites?: { threadId: string; penName: string }[],
  ): Promise<void> {
    const previousId = me?.id ?? null;
    const nextId = nextMe?.id ?? null;
    // Reader-filtered search results must not survive a change in
    // what this reader may see (languages/blocks) even under the
    // same identity (perf item 2); the identity wipe below covers
    // the account-switch case.
    if (readerKey(me) !== readerKey(nextMe)) wipeSearchCaches();
    me = nextMe;
    if (nextSentInvites !== undefined) sentInvites = nextSentInvites;
    if (previousId === nextId) {
      notify(["me"]);
      return;
    }
    identityEpoch += 1;
    const epoch = identityEpoch;
    wipeCaches();
    const hash = await accountHashFor(nextId);
    if (disposed || epoch !== identityEpoch) return;
    currentHash = hash;
    try {
      if (nextId === null) {
        await store.wipeExcept(SIGNED_OUT_PARTITION);
      } else if (previousId === null) {
        await store.wipeExcept(hash, [SIGNED_OUT_PARTITION]);
      } else {
        await store.wipeExcept(hash);
      }
    } catch {
      /* a failed wipe still leaves in-memory stores cleared */
    }
    if (disposed || epoch !== identityEpoch) return;
    await loadDraftsFor(hash);
    if (disposed || epoch !== identityEpoch) return;
    notify(["me", "threads", "notifications", "drafts", "feed", "profile"]);
  }

  async function refreshMe(): Promise<boolean> {
    try {
      const state = await transport.getMeState();
      await applyMe(state?.me ?? null, state?.sentInvites);
      return true;
    } catch {
      return false;
    }
  }

  async function refreshSentInvites(): Promise<void> {
    try {
      sentInvites = await transport.fetchSentInvites();
      notify(["me"]);
    } catch {
      /* keep the last known list */
    }
  }

  /**
   * Warm the public-mark cache for the visible slice ids of these
   * cards in one batched lookup (D-51). Best-effort: a failed prime
   * leaves cards rendering name-only colophons, exactly the
   * pre-D-51 behaviour, never a failed page.
   */
  async function primeHandMarks(cards: readonly FeedCard[]): Promise<void> {
    const fetchMarks = transport.fetchHandMarksByIds;
    if (fetchMarks === undefined) {
      return;
    }
    const missing = [
      ...new Set(
        cards.flatMap((card) =>
          card.visibleStitches.flatMap((stitch) =>
            stitch.handMarkId !== null ? [stitch.handMarkId] : [],
          ),
        ),
      ),
    ].filter((id) => !handMarkById.has(id));
    if (missing.length === 0) {
      return;
    }
    try {
      const marks = await fetchMarks(missing);
      for (const mark of marks ?? []) {
        handMarkById.set(mark.id, mark);
      }
    } catch {
      /* name-only colophons until a later fetch resolves them */
    }
  }

  async function refetchThreadIntoCache(threadId: string): Promise<void> {
    try {
      const thread = await transport.fetchThread(threadId);
      if (thread !== null) threadCache.set(thread.id, thread);
      notify(["threads"]);
    } catch {
      /* keep the cached copy */
    }
  }

  function applyPoll(poll: PollResponse): void {
    let notificationsChanged = false;
    for (const row of poll.notifications) {
      const notification = bellRowToNotification(row);
      const existing = notificationById.get(notification.id);
      if (
        !existing ||
        JSON.stringify(existing) !== JSON.stringify(notification)
      ) {
        notificationById.set(notification.id, notification);
        notificationsChanged = true;
      }
    }
    if (notificationById.size > MAX_NOTIFICATIONS) {
      const ordered = sortNotifications([...notificationById.values()]);
      for (const excess of ordered.slice(MAX_NOTIFICATIONS)) {
        notificationById.delete(excess.id);
      }
      notificationsChanged = true;
    }
    const moveChanged =
      JSON.stringify(yourMoveHeads) !== JSON.stringify(poll.yourMove);
    yourMoveHeads = poll.yourMove;
    unreadCount = poll.unreadCount;
    if (notificationsChanged || moveChanged) {
      notify(["notifications"]);
    }
  }

  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let pollDelay = POLL_OK_MS;
  let pollInFlight = false;

  function schedulePoll(delay: number): void {
    if (disposed) return;
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void pollTick();
    }, delay);
  }

  async function pollTick(): Promise<void> {
    if (disposed || pollInFlight) return;
    const doc = typeof document === "undefined" ? null : document;
    if (doc?.hidden) {
      schedulePoll(pollDelay);
      return;
    }
    if (me === null) {
      schedulePoll(POLL_OK_MS);
      return;
    }
    pollInFlight = true;
    try {
      const poll = await transport.pollOnce(null, 50);
      pollDelay = POLL_OK_MS;
      if (!disposed) applyPoll(poll);
    } catch {
      pollDelay = POLL_FAIL_MS;
    } finally {
      pollInFlight = false;
    }
    schedulePoll(pollDelay);
  }

  function onVisibilityOrFocus(): void {
    const doc = typeof document === "undefined" ? null : document;
    if (doc?.hidden) return;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    void pollTick();
  }

  async function start(): Promise<void> {
    if (started || disposed) return;
    started = true;
    settleStartGate();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityOrFocus);
      window.addEventListener("focus", onVisibilityOrFocus);
    }
    // Drafts hydrate before the first ready snapshot (code#11).
    await loadDraftsFor(currentHash);
    const [meState, seedResult] = await Promise.allSettled([
      transport.getMeState(),
      transport.fetchSeed("en"),
    ]);
    if (meState.status === "fulfilled") {
      await applyMe(
        meState.value?.me ?? null,
        meState.value?.sentInvites,
      );
    }
    if (seedResult.status === "fulfilled") {
      seed = seedResult.value.word;
      seedGloss = seedResult.value.gloss;
    }
    ready = true;
    notify(["me"]);
    // First poll establishes the bell; failures back off quietly.
    if (me !== null && !disposed) {
      await pollTick();
    } else {
      schedulePoll(POLL_OK_MS);
    }
  }

  function dispose(): void {
    disposed = true;
    settleStartGate();
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = null;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
    }
    listeners.clear();
    for (const set of Object.values(surfaceListeners)) set.clear();
  }

  async function guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw mapTransportError(error);
    }
  }

  const client: HttpStitchedClient = {
    publicStatsByPenName,

    start,
    dispose,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeSurface(surface, listener) {
      surfaceListeners[surface].add(listener);
      return () => {
        surfaceListeners[surface].delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => snapshot,
    getYourMoveHeads: () => yourMoveHeads,
    getUnreadCount: () => unreadCount,
    accountHash: () => currentHash,

    async signIn(input: { penName: string }): Promise<void> {
      // Sim-only skeleton login (F2): never exists in this client.
      void input;
      throw new StitchedError("not-allowed");
    },

    async signOut(): Promise<void> {
      if (!(await transportReady())) throw new StitchedError("offline");
      let failure: unknown = null;
      try {
        await transport.signOut();
      } catch (error) {
        failure = error;
      }
      // Local private state goes regardless of the network outcome.
      await applyMe(null, []);
      if (failure !== null) throw mapTransportError(failure);
    },

    async signOutEverywhere(): Promise<void> {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.signOutEverywhere());
      // Wipe on the response, before the next me fetch (S17/F1).
      sentInvites = [];
      await applyMe(null, []);
      await refreshMe();
    },

    requestMagicLink: async (input) => {
      if (!(await transportReady())) throw new StitchedError("offline");
      return guard(() => transport.requestMagicLink(input));
    },

    async claimPenName(input) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.claimPenName(input));
      await refreshMe();
    },

    checkPenNameAvailability: async (penName, token) => {
      if (!(await transportReady())) throw new StitchedError("offline");
      return guard(() => transport.checkPenNameAvailability(penName, token));
    },

    async openThread(input) {
      if (!(await transportReady())) throw new StitchedError("offline");
      const thread = await guard(() => transport.openThread(input));
      threadCache.set(thread.id, thread);
      notify(["threads"]);
      await refreshMe();
      return thread;
    },

    async addStitch(input) {
      // The caller-supplied clientMutationId is reused verbatim on
      // retry (composer-minted, plan 15); this client never mints
      // sequential ids and never re-mints per attempt.
      if (!(await transportReady())) throw new StitchedError("offline");
      const stitch = await guard(() => transport.addStitch(input));
      const cached = threadCache.get(input.threadId);
      if (cached && !cached.stitches.some((s) => s.id === stitch.id)) {
        const merged = {
          ...cached,
          stitches: [...cached.stitches, stitch].sort((a, b) =>
            a.createdAt === b.createdAt
              ? 0
              : a.createdAt.localeCompare(b.createdAt),
          ),
        };
        // Strands (ST0): recompute the strand shape over the merged
        // stitches, keeping the knotted ends the cache already knew.
        threadCache.set(cached.id, {
          ...merged,
          strands: deriveStrands(
            merged,
            cached.strands.filter((strand) => strand.knotted).map((strand) => strand.endStitchId),
          ),
        });
        notify(["threads"]);
      }
      await refreshMe();
      return stitch;
    },

    async requestSecondRead(input) {
      if (!(await transportReady())) throw new StitchedError("offline");
      const requestSecondRead = transport.requestSecondRead;
      if (typeof requestSecondRead !== "function") {
        throw new StitchedError("unknown");
      }
      await guard(() => requestSecondRead(input));
    },

    async knot(threadId, endStitchId) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.knot(threadId, endStitchId));
      await refetchThreadIntoCache(threadId);
    },

    async invite(input) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.invite(input));
      await refreshSentInvites();
    },

    async toggleKeep(threadId) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.toggleKeep(threadId));
      const cached = threadCache.get(threadId);
      if (cached) {
        threadCache.set(threadId, { ...cached, keptByMe: !cached.keptByMe });
        notify(["threads"]);
      }
      await refreshMe();
    },

    async toggleFollow(penName) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.toggleFollow(penName));
      await refreshMe();
    },

    async block(input) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.block(input));
      await refreshMe();
    },

    async report(stitchId) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.report(stitchId));
    },

    async markNotificationsRead() {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.markNotificationsRead());
      for (const [id, notification] of notificationById) {
        if (!notification.read) {
          notificationById.set(id, { ...notification, read: true });
        }
      }
      unreadCount = 0;
      notify(["notifications"]);
    },

    async markThreadRead(threadId) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.markThreadRead(threadId));
      await refreshMe();
    },

    async setReadLanguages(langs) {
      if (me === null) {
        // Signed out / unclaimed: a local preference (persisted on
        // this device); feed pages filter by it client-side below.
        signedOutReadLanguages = [...langs];
        persistSignedOutReadLanguages(signedOutReadLanguages);
        feedCache.clear();
        wipeSearchCaches();
        notify(["me", "feed"]);
        return;
      }
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.setReadLanguages(langs));
      await refreshMe();
    },

    async setHandMark(mark) {
      if (!(await transportReady())) throw new StitchedError("offline");
      await guard(() => transport.setHandMark(mark));
      await refreshMe();
    },

    async setProfileNote(note) {
      if (!(await transportReady())) throw new StitchedError("offline");
      const save = transport.setProfileNote;
      if (save === undefined) throw new StitchedError("unknown");
      await guard(() => save(note));
      await refreshMe();
    },

    search: async (query) => {
      if (!(await transportReady())) return { writers: [], tags: [], threads: [] };
      const key = searchCacheKey(query);
      const hit = searchCache.get(key);
      if (hit !== undefined) {
        // Refresh recency so live queries stay resident (LRU).
        searchCache.delete(key);
        searchCache.set(key, hit);
        return hit;
      }
      const pending = searchInFlight.get(key);
      if (pending !== undefined) return pending;
      const promise = guard(() => transport.search(query))
        .then((found) => {
          searchInFlight.delete(key);
          putBounded(searchCache, key, found);
          return found;
        })
        .catch((error: unknown) => {
          searchInFlight.delete(key);
          throw error;
        });
      searchInFlight.set(key, promise);
      return promise;
    },
    cachedSearch: (query) => searchCache.get(searchCacheKey(query)) ?? null,
    suggestTags: async (prefix) => {
      if (!(await transportReady())) return [];
      const hit = suggestTagsCache.get(prefix);
      if (hit !== undefined) {
        suggestTagsCache.delete(prefix);
        suggestTagsCache.set(prefix, hit);
        return hit;
      }
      const pending = suggestTagsInFlight.get(prefix);
      if (pending !== undefined) return pending;
      const promise = guard(() => transport.suggestTags(prefix))
        .then((found) => {
          suggestTagsInFlight.delete(prefix);
          putBounded(suggestTagsCache, prefix, found);
          return found;
        })
        .catch((error: unknown) => {
          suggestTagsInFlight.delete(prefix);
          throw error;
        });
      suggestTagsInFlight.set(prefix, promise);
      return promise;
    },

    async fetchFeedPage(kind, cursor, opts) {
      if (!(await transportReady())) return { cards: [], nextCursor: null };
      const page = await guard(() => transport.fetchFeedPage(kind, cursor, opts));
      feedCache.set(`${kind}:${cursor ?? ""}`, page);
      notify(["feed"]);
      // Signed-out viewer: the server cannot filter by a local
      // preference, so cards outside it are dropped here.
      // Undetermined-language cards show for every reader (sim parity).
      // First-page exclusion (U6): the server action does not take the
      // option yet, so excluded picks drop here on page one only.
      const exclude =
        cursor === undefined && opts?.excludeThreadIds !== undefined && opts.excludeThreadIds.length > 0
          ? new Set(opts.excludeThreadIds)
          : null;
      const visible =
        exclude === null ? page.cards : page.cards.filter((card) => !exclude.has(card.id));
      const result =
        me !== null || signedOutReadLanguages.length === 0
          ? { cards: visible, nextCursor: page.nextCursor }
          : {
              cards: visible.filter(
                (card) =>
                  card.lang === "und" || signedOutReadLanguages.includes(card.lang),
              ),
              nextCursor: page.nextCursor,
            };
      await primeHandMarks(result.cards);
      return result;
    },

    async fetchThread(id) {
      if (!(await transportReady())) return null;
      const thread = await guard(() => transport.fetchThread(id));
      if (thread !== null) {
        threadCache.set(thread.id, thread);
        notify(["threads"]);
      }
      return thread;
    },

    async fetchProfilePage(penName, cursor) {
      if (!(await transportReady())) return { profile: null, nextCursor: null };
      const page = await guard(() =>
        transport.fetchProfilePage(penName, cursor),
      );
      profileCache.set(`${penName}:${cursor ?? ""}`, page);
      if (cursor === undefined && page.profile !== null) {
        if (page.profile.publicStats !== null) {
          publicStatsByPenName.set(penName, page.profile.publicStats);
        } else {
          publicStatsByPenName.delete(penName);
        }
        notify(["profile"]);
      }
      await primeHandMarks(page.profile?.threads ?? []);
      return page;
    },

    async fetchHandMarksByIds(markIds) {
      const wanted = [...new Set(markIds.filter((id) => typeof id === "string" && id !== ""))];
      const missing = wanted.filter((id) => !handMarkById.has(id));
      const fetchMarks = transport.fetchHandMarksByIds;
      if (missing.length > 0 && fetchMarks !== undefined && (await transportReady())) {
        const marks = await guard(() => fetchMarks(missing));
        for (const mark of marks ?? []) {
          handMarkById.set(mark.id, mark);
        }
      }
      return wanted.flatMap((id) => {
        const mark = handMarkById.get(id);
        return mark === undefined ? [] : [mark];
      });
    },

    async fetchNotificationsPage(cursor) {
      if (!(await transportReady())) return { notifications: [], nextCursor: null };
      const poll = await guard(() => transport.pollOnce(cursor ?? null, 50));
      const notifications = poll.notifications.map(bellRowToNotification);
      for (const notification of notifications) {
        notificationById.set(notification.id, notification);
      }
      if (notificationById.size > MAX_NOTIFICATIONS) {
        const ordered = sortNotifications([...notificationById.values()]);
        for (const excess of ordered.slice(MAX_NOTIFICATIONS)) {
          notificationById.delete(excess.id);
        }
      }
      yourMoveHeads = poll.yourMove;
      unreadCount = poll.unreadCount;
      notify(["notifications"]);
      return { notifications, nextCursor: poll.nextCursor };
    },

    async getInviteCandidates(threadId) {
      if (!(await transportReady())) return [];
      const candidates = await guard(() =>
        transport.getInviteCandidates(threadId),
      );
      inviteCandidateCache.set(threadId, candidates);
      return candidates;
    },

    async fetchSeed(lang) {
      if (!(await transportReady())) return { word: "", gloss: null };
      const result = await guard(() => transport.fetchSeed(lang ?? "en"));
      if ((lang ?? "en") === "en") {
        seed = result.word;
        seedGloss = result.gloss;
        notify(["me"]);
      }
      return result;
    },

    async fetchSentInvites() {
      if (!(await transportReady())) return [];
      const invites = await guard(() => transport.fetchSentInvites());
      sentInvites = invites;
      notify(["me"]);
      return invites;
    },

    async fetchMyAnonymousThreads() {
      const transportFetch = transport.fetchMyAnonymousThreads;
      if (transportFetch === undefined || !(await transportReady())) {
        return [];
      }
      return guard(() => transportFetch());
    },

    async getPublicStats(penName) {
      const cached = publicStatsByPenName.get(penName);
      if (cached) return cached;
      await client.fetchProfilePage(penName);
      return publicStatsByPenName.get(penName) ?? null;
    },

    getMyStats: async () => {
      if (!(await transportReady())) {
        return { threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 };
      }
      return guard(() => transport.getMyStats());
    },

    async getEmailPreferences() {
      if (!(await transportReady())) {
        return { ...DEFAULT_EMAIL_PREFERENCES };
      }
      if (emailPreferencesCache) return emailPreferencesCache;
      const getEmailPreferences = transport.getEmailPreferences;
      if (typeof getEmailPreferences !== "function") {
        return { ...DEFAULT_EMAIL_PREFERENCES };
      }
      const prefs = await guard(() => getEmailPreferences());
      emailPreferencesCache = prefs;
      notify(["me"]);
      return prefs;
    },

    async setEmailPreferences(prefs) {
      if (!(await transportReady())) {
        throw new StitchedError("not-allowed");
      }
      const setEmailPreferences = transport.setEmailPreferences;
      if (typeof setEmailPreferences !== "function") {
        throw new StitchedError("unknown");
      }
      const saved = await guard(() => setEmailPreferences(prefs));
      emailPreferencesCache = saved;
      notify(["me"]);
    },

    getPrivateStats: async () => {
      const transportFetch = transport.getPrivateStats;
      if (transportFetch === undefined || !(await transportReady())) {
        return { days: [], includesAnonymous: false, keptByReaders: 0 };
      }
      return guard(() => transportFetch());
    },

    async saveDraft(draft) {
      if (isEmptyDraft(draft)) {
        await client.discardDraft?.(draftKeyOf(draft));
        return;
      }
      try {
        await store.saveDraft(currentHash, draft);
      } catch (error) {
        throw mapTransportError(
          error instanceof StitchedError ? error : new StitchedError("offline"),
        );
      }
      const key = draftKeyOf(draft);
      const matches = (d: Draft): boolean =>
        d.kind === key.kind &&
        (key.kind === "new-thread" || (d.kind === "stitch" && d.threadId === key.threadId));
      drafts = [...drafts.filter((d) => !matches(d)), draft].sort((a, b) =>
        a.updatedAt.localeCompare(b.updatedAt),
      );
      notify(["drafts"]);
    },

    async discardDraft(key: DraftKey) {
      await store.discardDraft(currentHash, key);
      const matches = (d: Draft): boolean =>
        d.kind === key.kind &&
        (key.kind === "new-thread" || (d.kind === "stitch" && d.threadId === key.threadId));
      drafts = drafts.filter((d) => !matches(d));
      notify(["drafts"]);
    },
  };

  if (deps.autoStart !== false) {
    void start();
  }

  return client;
}

export { errorCode };

