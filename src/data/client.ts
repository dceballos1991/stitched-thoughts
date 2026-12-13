// The one seam between UI and data. The simulator implements it today; a real backend will later.
//
// Contract note (code#17): `ClientState.seedGloss` carries no terminal
// period — the UI appends it when it shows the gloss
// ("hoarfrost — white frost on grass."). A gloss that already ends with
// a period would read with a double stop; strip it client-side.
import type { ClientState, DailyWallCard, Draft, DraftKey, EmailPreferences, Form, HandMark, InviteCandidate, MyStats, PublicStats, SearchQuery, SearchResults, Signature, SignupLetters, Stitch, Thread, HandId } from "@/domain/types";
import type { FeedKind, FeedPage, NotificationsPage, ProfilePage } from "./feed-card";

/**
 * The write-first sign-in gate (plan 15 mounts through this hook only,
 * plan 14b's auth dialog registers the opener): resolves "claimed"
 * only after a successful pen-name claim, "abandoned" on
 * close/abandon/expire and whenever no opener is registered.
 */
export type SignInGateContextValue = {
  /** `note` names why sign-in is asked (e.g. a daily-line publish). */
  requestSignIn(note?: string): Promise<"claimed" | "abandoned">;
  registerSignInOpener(opener: ((note?: string) => Promise<"claimed" | "abandoned">) | null): void;
};

/**
 * One local day of my own writing (wave 2, W11): words written,
 * stitches published and threads opened that day. `date` is the
 * writer-local spool day (YYYY-MM-DD). Only ever the caller's own
 * numbers — no method anywhere asks for another writer's days.
 */
export type PrivateDayStats = {
  date: string;
  words: number;
  stitches: number;
  threadsOpened: number;
};

/**
 * My per-day writing record (wave 2, W11), owner-only by
 * construction: the seam takes no pen name, so there is no way to
 * ask for anyone else's days, and the payload carries no identity.
 * `includesAnonymous` is false when recent auth is absent — the
 * days then count named work only, mirroring `getMyStats`.
 * `keptByReaders` (wave 6) counts distinct other writers who kept
 * any thread I have a stitch in — one per reader, never per keep,
 * and never myself. It follows the same anonymous basis as the
 * days (named only without recent auth); pen names never cross
 * this seam, only the count.
 */
export type PrivateStats = {
  days: PrivateDayStats[];
  includesAnonymous: boolean;
  keptByReaders: number;
};

export type StitchedClient = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ClientState;
  getServerSnapshot(): ClientState;

  /**
   * Sim only: the simulator's fake login. Real sign-in is the magic-link
   * flow below; this name never appears in the HTTP client and is
   * excluded from the conformance matrix.
   */
  signIn(input: { penName: string; letters?: SignupLetters }): Promise<void>;
  signOut(): Promise<void>;
  /** Sign out on every device (server plan 03; settings surface 14b). */
  signOutEverywhere(): Promise<void>;
  /**
   * Ask for a magic sign-in link (5-minute, single-use token, plan 03).
   * The Turnstile token is pass-through; enforcement is server-side.
   */
  requestMagicLink(input: { email: string; turnstileToken: string }): Promise<void>;
  /**
   * Claim the pen name for a signed-in-but-unclaimed session. The two
   * attestations are the literal-true contract form of the 16+ age rule
   * (no region field exists) and the terms acceptance: `false` or
   * missing refuses with `not-allowed` and writes no row. The timezone
   * is stored server-side and never serialised back.
   */
  claimPenName(input: {
    penName: string;
    timezone: string;
    readLanguages: string[];
    acceptTerms: true;
    ageAttestation: true;
    turnstileToken: string;
    /**
     * The claim-screen letters boxes (G1 amended 2026-12-12):
     * weekly starts pre-checked outside the EU/EEA, UK and
     * Switzerland and unchecked inside them (W13), daily always
     * unticked. Submitting the pen name records the chosen
     * cadence through the consent ledger as source "signup"
     * (both ticked is daily, which includes the weekly letter);
     * neither ticked records nothing. Omitted behaves as
     * neither ticked.
     */
    letters?: SignupLetters;
    /**
     * How the presented weekly default was decided (W13): the
     * opening `defaultChecked` and its `regionBasis` ("ip" from
     * the server country header, "timezone" from the browser
     * fallback, "unknown" when neither signal existed). The
     * server stamps both on the signup grant's ledger metadata;
     * when its own country header resolves, that answer wins.
     * Omitted stamps the unknown safe default.
     */
    region?: {
      defaultChecked: boolean;
      regionBasis: "ip" | "timezone" | "unknown";
    };
  }): Promise<void>;
  /**
   * Is this pen name claimable right now? Server-side it requires a
   * signed-in unclaimed session plus Turnstile, with padded answers;
   * the token is pass-through, enforcement is never client-side.
   */
  checkPenNameAvailability(penName: string, turnstileToken: string): Promise<{ available: boolean }>;

  /**
   * Open a thread. `tags` are the opener's 0–3 thread tags: the client
   * forgivingly normalises each one (`normalizeTag`), then applies the
   * strict `validateTags` check to the normalised list — anything
   * invalid after normalisation, a duplicate, or more than 3 rejects
   * with `invalid-tags`. `lang` is a BCP-47 primary subtag; omitted or
   * unusable, it is auto-detected from the opening.
   *
   * `dailyLineId` (daily line round, WP0; plan 18 backend support) names today's
   * line this opening continues. It is checked against today's line for the
   * opener's shard: a stale or wrong-shard id opens an ordinary headless thread
   * instead (`dailyLineId: null` on the result) and never blocks publishing.
   * Head words never spend spool and never count toward either thread cap.
   *
   * Every thread the seam serves (snapshots, open results, profiles, feed
   * cards) also carries `dailyLineHead`: the head words resolved from the line
   * table by its `dailyLineId` at serve time — derived, never stored on the
   * thread, and null for headless threads — so a past day's thread still shows
   * the head it began with.
   *
   * `clientMutationId` is required: a retry with the same key returns the
   * existing thread with no double spool debit, detected before any other check.
   */
  openThread(input: { form: Form; title: string | null; text: string; signature: Signature; useSeed: boolean; tags: string[]; lang?: string; dailyLineId?: string; clientMutationId: string }): Promise<Thread>;
  /**
   * The reveal wall for one line (daily line round, WP0): at most six
   * other continuations of that line as words-only cards — thread id
   * and the continuation's opening words, nothing else. No bylines,
   * times, counts, colours, or owner fields cross this seam, and the
   * order is shuffled with a stable per-viewer-per-day seed (ruling
   * T3), so reopening the sheet never reshuffles the sample. Gating
   * (only after a publish today) is the caller's; an unknown line id
   * returns no cards. Optional while clients grow into it: a client
   * without it has no wall.
   */
  getDailyWall?(lineId: string): Promise<DailyWallCard[]>;
  /**
   * Universal search (round 3, code#13; privacy F3/F4/F8/F9 — this
   * docblock is the full contract a backend must implement): the
   * client does the matching — writers, tags, threads — and the UI
   * never searches the snapshot itself. Async and backend-shaped.
   * Anonymity is enforced inside: a writer result only ever leads to
   * named stitches, and a thread row matched by an anonymous stitch
   * shows a window of the words and nothing about who wrote them.
   *
   * Scope: `scope` defaults to "all". A leading `#` in `q` means the
   * tags scope and a leading `@` the writers scope, and either prefix
   * wins over an explicit `query.scope`. The tags scope returns the
   * matching tag rows plus the threads carrying a matching tag (scored
   * by the tag alone, snippet and byline null) — never stitch-text
   * matches.
   *
   * Limit: caps each group separately. Default 20; fractional values
   * floor; a limit ≤ 0 returns empty groups; a non-finite limit falls
   * back to the default. An empty term (or only a prefix) returns
   * empty groups.
   *
   * Languages and blocks: thread results and the tag corpus are
   * filtered to the reader's languages unless `allLanguages` is set;
   * the writers group is never language-filtered (pen names have no
   * language). The reader's blocks apply before scoring, snippet
   * selection and every projection (F8): a thread whose opening hand
   * is blocked never surfaces, a blocked stitch never scores, quotes
   * or names a byline, and writers/tags come only from visible work.
   * Reader context comes from the session, never from a
   * client-supplied list.
   *
   * Ordering: already ordered by the client/server — the UI never
   * re-sorts. Writers by score, then pen name. Tags by score, then
   * tag text (no counts anywhere, F9). Threads by relevance (best of
   * title, tag and best visible stitch; in the tags scope, tag only),
   * then the server-internal opaque rank frozen at the daily snapshot
   * boundary and bucketed coarsely, then newest thread first, then
   * thread id. Rank itself never appears in any payload (F4), and no
   * hand identity ever takes part.
   *
   * Thread rows are v2 projections (`SearchThreadResult`, D-36): a
   * feed card carries the thread, a windowed snippet carries the
   * match (ranges recomputed on the window), and `matchedStitchId` is
   * present only when the matched stitch was signed named and is
   * visible to this reader — absent, never null, for anonymous and
   * title/tag-only matches. No thread count anywhere. `snippet` is
   * null when no stitch matched (title- or tag-only match, or tags
   * scope). The card carries the result, so the UI fetches the thread
   * on tap only.
   *
   * A daily-line head scores like a title (daily line round, WP0): a match
   * found only in the head carries no snippet and no `matchedStitchId` — the
   * head is a given of the day with no hand to name. The card still carries
   * the head through `dailyLineId`/`dailyLineHead`.
   */
  search(query: SearchQuery): Promise<SearchResults>;
  /**
   * Synchronous probe of the client's query cache (perf item 2/3):
   * the settled results for this exact query when a previous answer
   * is already in memory, else null. Lets the search hook paint a
   * repeat query (backspace, overshoot correction) without waiting
   * out the debounce. Optional: clients without a query cache (the
   * simulator answers from its snapshot index instead) omit it.
   */
  cachedSearch?(query: SearchQuery): SearchResults | null;
  /**
   * Paged reads (D-34 projections; transports land in plans 06/07/08).
   * Cursors are opaque strings; `nextCursor` is null at the end.
   * Facade state (`threads`, notifications, drafts) stays for the
   * surfaces plan 14a retains; these methods feed the paged surfaces.
   */
  /**
   * `excludeThreadIds` (ux apply U6, R1 server dedupe) applies only to
   * the first page (`cursor` undefined): seed/door picks the reader
   * already sees above the feed stay out of that page server-side.
   * Later pages are unaffected; the feed still de-duplicates by id.
   */
  fetchFeedPage(kind: FeedKind, cursor?: string, opts?: { excludeThreadIds?: string[] }): Promise<FeedPage>;
  /**
   * The whole thread (at most 8 stitches per strand, at most 3
   * strands, in publish order with parent links and the strand
   * projection carried on `Thread.strands`) with the viewer overlay
   * applied. Block filtering of the display list stays client-side
   * (D-10): the body text itself is public thread text. Null when
   * the thread is not found or not visible to this reader.
   */
  fetchThread(id: string): Promise<Thread | null>;
  /** One writer's profile page of feed cards; null profile when not found. */
  fetchProfilePage(penName: string, cursor?: string): Promise<ProfilePage>;
  /**
   * Public hand-mark bodies for a set of mark ids (D-51, plan 14c):
   * the frozen FeedCard carries ids only, so card surfaces resolve
   * the visible slice's marks here to draw colophons. Public marks
   * only — deleted, hidden, and unpinned ids resolve to nothing,
   * and no writer id is ever in a returned mark. Optional while
   * clients grow into it; the real arms implement it.
   */
  fetchHandMarksByIds?(markIds: string[]): Promise<HandMark[]>;
  /** The bell history, walked by the poll cursor (plan 08's endpoint). */
  fetchNotificationsPage(cursor?: string): Promise<NotificationsPage>;
  /** Writers I may invite to continue a thread, with their recent lines. */
  getInviteCandidates(threadId: string): Promise<InviteCandidate[]>;
  /** Today's seed word and gloss ("en" at launch, unfiltered). */
  fetchSeed(lang?: string): Promise<{ word: string; gloss: string | null }>;
  /** Invites I have sent (the same rows `ClientState.sentInvites` carries). */
  fetchSentInvites(): Promise<{ threadId: string; penName: string }[]>;
  /**
   * One writer's frozen daily public numbers, fetched per profile
   * (privacy F7): named work only, as of the last UTC boundary. Null
   * when no snapshot exists for the writer. Optional while test
   * doubles grow into it; a real client must implement it per profile
   * only — never a bulk map of every writer.
   */
  getPublicStats?(penName: string): Promise<PublicStats | null>;
  /**
   * Consented second read of rejected words (plan 20, D-53): submits
   * the kept draft text for a tier-2 read in the thread's context.
   * Optional while test doubles grow into it; the real arms bind
   * WP-D's `submitSecondRead` core. Resolves once queued; the
   * outcome arrives as a bell notice, never inline.
   */
  requestSecondRead?(input: { text: string; threadId: string }): Promise<void>;
  /**
   * Existing tags for converging spellings (privacy F17): the prefix
   * is trimmed and one leading `#` is optional. Whole-tag prefix
   * matches come first, then token-score matches; ties are
   * alphabetical — no usage counts order results (F9). At most 10
   * results, scoped to the reader-visible corpus: the reader's
   * languages and blocks filter exactly as in search.
   */
  suggestTags(prefix: string): Promise<string[]>;
  /**
   * Whole threads holding one of my anonymous stitches, newest
   * anonymous stitch first (the /me surface, plan 14b). Optional
   * while clients grow into it; the real arms resolve the list
   * server-side through the recent-auth definer, never from a
   * snapshot scan. Empty without recent auth.
   */
  fetchMyAnonymousThreads?(): Promise<Thread[]>;
  /** Set the reader's languages (primary subtags; [] = all). Applies signed in or out. */
  setReadLanguages(langs: string[]): Promise<void>;
  /**
   * My live counts including anonymous work. `anonymousStitches` is
   * null without recent auth (never a fabricated 0); signed out the
   * named counts are zero and the anonymous count is null.
   */
  getMyStats(): Promise<MyStats>;
  /**
   * My lifecycle email preferences (plan 21, D-54): every stream
   * defaults off; the weekly letter alone may already be ticked
   * from signup (G1 amended 2026-12-12). Optional while clients
   * grow into it; the real arms implement it against WP-D's surface.
   * Signed out, resolves the all-off defaults.
   */
  getEmailPreferences?(): Promise<EmailPreferences>;
  /**
   * Replace my lifecycle email preferences (plan 21): the server
   * diffs streams through the consent ledger, so preferences and
   * ledger never diverge. Signed out, rejects `not-allowed`.
   */
  setEmailPreferences?(prefs: EmailPreferences): Promise<void>;
  /**
   * My per-day writing record for /me (wave 2, W11): days ascending,
   * each with words written, stitches and threads opened on that
   * local day, plus `keptByReaders` — how many distinct other
   * writers have kept any thread I have a stitch in (wave 6).
   * Owner-only — the caller is always the subject, so no
   * pen name is accepted or needed, and no other writer's numbers
   * can cross this seam. Anonymous work counts only under recent
   * auth (`includesAnonymous`); signed out, days are empty and the
   * reader count is 0. Optional
   * while clients grow into it; the real arms implement it.
   */
  getPrivateStats?(): Promise<PrivateStats>;
  /**
   * Publish a stitch (pessimistic, D-11). `clientMutationId` is
   * required and retry-safety only: the composer mints it once per
   * attempt sequence and reuses it on retry, and a retry with the same
   * key returns the existing stitch with no double spool debit before
   * any other check runs.
   *
   * Strands (ST0, D-52; binding rules §1–§4): `afterStitchId` is the
   * stitch the writer was continuing — the end of the strand they
   * were reading, or the stitch a deliberate split starts from. The
   * published stitch records it as `parentStitchId`. Omitted or null
   * continues the default strand's end (the strand with the most
   * recent stitch), which is what a strand-unaware caller means by
   * "the tail"; strand-aware composers always pass it. Two verdicts
   * guard a publish whose target has moved:
   *
   * - Collision is never silent (§2): when `afterStitchId` already
   *   has a continuation and `startStrand` is not set, the publish
   *   rejects with a `thread-moved` StitchedError carrying
   *   `newStitches` — everything that landed under that stitch,
   *   unseen, in publish order. Nothing is published and no spool is
   *   spent; the draft stays. The composer then retries with the
   *   same `clientMutationId` either after the last new stitch
   *   ("add mine after theirs.", the writer may edit first) or with
   *   the original `afterStitchId` plus `startStrand: true`
   *   ("start a strand from where i was.").
   * - Split limits (§3): a publish that would give a stitch a third
   *   continuation rejects `continuation-limit`; one that would
   *   create a fourth strand rejects `strand-limit`. A deliberate
   *   split sets `startStrand: true` with `afterStitchId` at a stitch
   *   that already has a continuation; the flag is meaningless (and
   *   harmless) at a stitch with none.
   *
   * Caps are per strand (§4): the path to `afterStitchId` holds at
   * most 8 stitches and the per-mode thread caps, or the publish
   * rejects `thread-full` (word room) / reports the strand knotted
   * through the usual gates. Twice-in-row reads along the target's
   * path — continuing my own stitch is refused wherever it sits —
   * while max-per-hand stays per whole thread (§4, unchanged).
   */
  addStitch(input: { threadId: string; text: string; signature: Signature; clientMutationId: string; afterStitchId?: string | null; startStrand?: boolean }): Promise<Stitch>;
  /**
   * Knot a strand (ST0, D-52; rules §5). `endStitchId` names the
   * strand by its end; omitted knots the default strand — on an
   * unsplit thread, the thread, exactly as before. Knotting the last
   * open strand knots the thread (`knottedAt` set, knotted
   * notification); knotting one strand of several closes only that
   * strand and notifies nobody. Only the opener knots, and only a
   * strand of 3+ stitches (see `canKnot`).
   */
  knot(threadId: string, endStitchId?: string): Promise<void>;
  /** invite a pen name to continue a thread you're in; they get an "invited" notification */
  invite(input: { threadId: string; penName: string }): Promise<void>;

  toggleKeep(threadId: string): Promise<void>;
  toggleFollow(penName: string): Promise<void>;
  block(input: { threadId: string; hand: HandId }): Promise<void>;
  report(stitchId: string): Promise<void>;
  markNotificationsRead(): Promise<void>;
  /**
   * Remember that I have now seen every stitch currently in this thread:
   * later stitches are "new since I last read" until I open it again.
   * Optional so clients without read state need not invent any; the
   * simulator implements it and a real client must be able to. Writes
   * for one thread apply in call order (code#10).
   */
  markThreadRead?(threadId: string): Promise<void>;
  /** set (or clear with null) my hand mark; future named stitches pin the new version */
  setHandMark(mark: Omit<HandMark, "id" | "createdAt"> | null): Promise<void>;
  /**
   * Set (or clear with null) my profile note (wave 8): the short
   * owner text resting under my pen name for visitors. The draft is
   * trimmed (CRLF folds to LF) and empty clears; the kept note is at
   * most 280 graphemes with 3 line breaks, or the call rejects
   * `too-long` (see `normalizeProfileNote`/`profileNoteProblem` in
   * domain rules). A moderation refusal rejects `not-a-stitch`;
   * signed out rejects `signed-out`. Optional while clients grow
   * into it; the real arms implement it.
   */
  setProfileNote?(note: string | null): Promise<void>;

  /**
   * Rest writing on this device (idea 2): autosave replaces the draft for
   * its thread (or the one new-thread draft). Saving an empty draft rests
   * nothing. Optional while clients grow into it; the real client must
   * implement it (on-device storage is enough — drafts never leave).
   * Drafts are keyed per identity (privacy F11): one writer's drafts are
   * never offered to another identity on the same device; they return
   * only when the same identity signs back in.
   *
   * Ordering and failures (code#10): writes for the same draft key apply
   * in call order, even when callers do not await them — a discard issued
   * before a save never lands after it. A rejected write rejects its
   * promise; the UI surfaces that as a quiet toast, never silent loss.
   * The first ready snapshot should already carry any resting drafts
   * (code#11), so an untouched composer never needs to save over one it
   * has not adopted.
   */
  saveDraft?(draft: Draft): Promise<void>;
  /**
   * Discard a resting draft by key (the composer's one explicit discard).
   * Same call-order guarantee as saveDraft for the same key; rejections
   * reach the caller for the same quiet toast.
   */
  discardDraft?(key: DraftKey): Promise<void>;
};
