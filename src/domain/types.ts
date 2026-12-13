import type { OpenBucket } from "./rules";
import type { CountUnit } from "./script-limits";

export type Form = "story" | "poem" | "lyric" | "fragment";
export type Signature = "named" | "anonymous";

/** An opaque id for one writer within one thread. Stable inside a thread, unrelated across threads. */
export type HandId = string;

/** A drawn hand mark: normalised outline polygons in a width×height box (units 0..width/height). */
export type HandMark = {
  id: string;
  width: number;
  height: number;
  /** one closed outline polygon per stroke, flattened [x0,y0,x1,y1,...], quantised to 0.1 */
  strokes: number[][];
  createdAt: string;
};

export type Stitch = {
  id: string;
  threadId: string;
  /**
   * The stitch this one continues (strands round, ST0; binding rules
   * §1). The opening has none (`null`). A writer always continues the
   * stitch they were reading: when that stitch already has a
   * continuation the writer had not seen, publishing returns the
   * `thread-moved` error instead of silently landing after a stitch
   * that was never read (rules §2; see `StitchedClient.addStitch`).
   * Helpers in `strands.ts` tolerate a pre-strand payload whose parent
   * is absent by falling back to array order (the linear chain).
   */
  parentStitchId: string | null;
  hand: HandId;
  signature: Signature;
  /** null when anonymous */
  penName: string | null;
  isMine: boolean;
  /** the author's hand mark version pinned when this stitch was written; always null/absent for anonymous stitches */
  handMark?: HandMark | null;
  text: string;
  createdAt: string;
};

/**
 * One strand of a thread (strands round, ST0): the path from the
 * opening to an end stitch. `length` counts every stitch on the path,
 * shared prefix included, so an end's `length` is its depth — and a
 * stitch's number in the reading column is its depth on its strand
 * (rules §6). Strands are ordered by creation, never by popularity
 * (rules §9): see `strandPaths` in `strands.ts` for how creation
 * order is derived from parent links alone.
 */
export type StrandRef = {
  endStitchId: string;
  length: number;
  knotted: boolean;
};

export type Thread = {
  id: string;
  form: Form;
  title: string | null;
  /** the daily seed word the thread was opened on, if the opener chose to use it */
  seed: string | null;
  /** 0–3 tags set by the opener for the whole thread; nobody can change them afterwards */
  tags: string[];
  /** BCP-47 primary subtag of the thread's language, auto-detected from the opening stitch */
  lang: string;
  /**
   * The id of today's-line entry this thread was opened on, or null for an
   * ordinary thread (daily line round, WP0). The head text itself is never
   * stored on the thread: it is resolved from the shard line table by id,
   * so copies cannot drift. The head is a given of the day — never a hand,
   * never counted in the eight-stitch cap, and carrying no byline, hand
   * mark, or thread colour.
   */
  dailyLineId: string | null;
  /**
   * The head words for `dailyLineId`, resolved from the line table when
   * the thread is served — derived at read time, never stored on the
   * thread, so a past day's thread still shows its head. Null exactly
   * when `dailyLineId` is null or no longer resolves. The head is a
   * given of its day: never a hand, never counted toward either cap or
   * the spool, and carrying no colour or byline.
   */
  dailyLineHead: string | null;
  /**
   * No `rank` field (privacy F4): the opaque ordering signal never
   * leaves the server/sim boundary. Clients receive already-ordered
   * projections only; nothing in a snapshot or search payload carries it.
   */
  createdAt: string;
  knottedAt: string | null;
  /** Whether I have kept this thread (a per-viewer overlay, never a live count). */
  keptByMe: boolean;
  /** in order; stitches[0] is the opening */
  stitches: Stitch[];
  /**
   * Every strand of this thread (strands round, ST0), in creation
   * order: one entry per end stitch. An unsplit thread has exactly
   * one strand, ending at its last stitch. Knots are per strand
   * (rules §5): `knottedAt` above is set only when every strand is
   * knotted, while an individual closed strand shows here with
   * `knotted: true` on a still-open thread. Derived from parent
   * links at serve time (`deriveStrands`), never stored separately
   * from them.
   */
  strands: StrandRef[];
};

export type Me = {
  id: string;
  penName: string;
  /**
   * Whether the pen name has been claimed (required, D-12): a
   * signed-in-but-unclaimed session is read-only until it claims.
   * The timezone is set at claim and never serialised (S24).
   */
  claimed: boolean;
  /** local dates (YYYY-MM-DD) with at least one published stitch */
  keptDates: string[];
  /**
   * Units published today per counting mode (required, D-15): the
   * word and char spools are independent pools.
   */
  spoolByUnit: Record<CountUnit, number>;
  /**
   * Words published today (local day of `ClientState.now`): the
   * word-pool compatibility field, always equal to `spoolByUnit.word`.
   * The char pool reads `spoolByUnit.char`; there is no second scalar.
   */
  wordsUsedToday: number;
  lastSignature: Signature | null;
  handMark?: HandMark | null;
  /**
   * The owner's note for readers (wave 8): plain text resting under
   * the pen name on the public profile, or null when none is kept.
   * Optional on shapes written before the note existed; every reader
   * treats absent as no note. Rules live in `rules.ts`
   * (`normalizeProfileNote`, `profileNoteProblem`).
   */
  profileNote?: string | null;
  following: string[];
  keeps: string[];
  /** languages I read, as BCP-47 primary subtags; an empty list means all languages */
  readLanguages: string[];
  blockedHands: { threadId: string; hand: HandId }[];
  /**
   * Per-thread last-read marker: threadId -> id of the last stitch I had
   * seen when I last opened the thread (or last published in it). Absent
   * for threads I have neither opened nor stitched in, so their stitches
   * are not "new" to me. Optional for states written before read markers.
   */
  lastReadStitchIds?: Record<string, string>;
};

/**
 * Lifecycle email streams (plan 21, D-54): the five opt-in letters
 * programmes. Transactional mail is not a stream and never opted out.
 * Onboarding letters ride `line` consent; return touches ride
 * `digest` consent (plan 21 §Frozen contracts).
 */
export type LifecycleStream =
  | "line"
  | "digest"
  | "invites"
  | "bound-month"
  | "product-notes";

/**
 * Today's Line letter cadence; `weekly` is the ticked default once a
 * writer opts in (G1). G1 amended 2026-12-12 by founder: at the
 * pen-name claim screen the weekly letter box is pre-checked (the
 * one screen where a stream may be preselected) — except in the
 * EU/EEA, UK and Switzerland, where W13 starts it unchecked; see
 * `SignupLetters`.
 */
export type LineCadence = "off" | "weekly" | "daily";

/**
 * The two letters boxes at pen-name claim (G1 as amended 2026-12-12,
 * W13 same day): `weekly` starts pre-checked except in the
 * EU/EEA, UK and Switzerland, where it starts unchecked; `daily`
 * always unticked. The domain keeps a single cadence, so both
 * ticked maps to `daily` — daily includes the weekly letter and
 * never sends twice (`signupCadence` in rules.ts). Unchecking
 * both records nothing.
 */
export type SignupLetters = {
  weekly: boolean;
  daily: boolean;
};

/** The writer's chosen send window in their claimed timezone (D-16); never preselected (G1). */
export type LifecycleWindow = "morning" | "evening";

/**
 * One writer's lifecycle email preferences (plan 21): every stream
 * defaults off and is never bundled with terms or the 16+
 * attestation. At claim the weekly letter box alone starts
 * pre-checked (G1 amended 2026-12-12 by founder; see
 * `SignupLetters`); every other stream starts unticked.
 * `pausedUntil` (a local spool day, YYYY-MM-DD) pauses sends
 * without withdrawing consent. The default value lives in
 * rules.ts (`DEFAULT_EMAIL_PREFERENCES`).
 */
export type EmailPreferences = {
  lineCadence: LineCadence;
  lineWindow: LifecycleWindow | null;
  digest: boolean;
  invites: boolean;
  boundMonth: boolean;
  productNotes: boolean;
  pausedUntil: string | null;
};

export type Notification = {
  id: string;
  /** moderation: a steward hid your stitch/thread — no actor, lead or colour, and no stitch is quoted. */
  kind: "stitched" | "knotted" | "invited" | "moderation";
  threadId: string;
  /** stitched: the stitcher (null if anonymous); invited: who invited you; knotted/moderation: null */
  penName: string | null;
  /** stitched: the stitch that arrived, so the bell can quote and land on it. Absent on older notices. */
  stitchId?: string;
  /** the arriving stitch's lead, stamped at fan-out; always null for moderation */
  stitchLead?: string | null;
  /** the arriving hand's colour rank; always null for moderation */
  colorSeq?: number | null;
  /** AI moderation category (plan 20); null on human-hide rows. Absent on older notices. */
  moderationCategory?: string | null;
  createdAt: string;
  read: boolean;
};

/**
 * The head of a your-move line (plan 08 produces these): the newest
 * unseen stitch of a thread I am in, with its thread-colour rank.
 */
export type YourMoveHead = {
  threadId: string;
  stitchId: string;
  actorPenName: string | null;
  stitchLead: string;
  threadLabel: string;
  colorSeq: number;
  createdAt: string;
};

/**
 * One invite candidate row: a pen name I may invite, with a recent
 * line from their latest named stitch in this thread, else null.
 */
export type InviteCandidate = { penName: string; recentLine: string | null };

/**
 * Writing kept aside on this device (idea 2, "drafts that rest"): a stitch
 * draft rests per thread, and one draft rests for a thread not yet opened.
 * `signature: null` means no explicit choice was made, so the usual default
 * (last signature) still applies on restore.
 */
export type StitchDraft = {
  kind: "stitch";
  threadId: string;
  text: string;
  signature: Signature | null;
  updatedAt: string;
};

export type NewThreadDraft = {
  kind: "new-thread";
  form: Form;
  title: string;
  text: string;
  signature: Signature | null;
  /** Thread tags chosen by the opener (round 3 WP1); absent on drafts written before tags. */
  tags?: string[];
  /** The opener's language override (primary subtag); null or absent means auto-detected from the opening. */
  lang?: string | null;
  /** Uncommitted tag text kept aside as typed (code#2); absent or empty when nothing is pending. */
  tagInput?: string;
  /**
   * The daily line this resting draft was started from, if any (WP0): a
   * line draft is the new-thread draft plus this id. Restore revalidates
   * it against today's line like any opening id. Absent on older drafts.
   */
  dailyLineId?: string | null;
  updatedAt: string;
};

export type Draft = StitchDraft | NewThreadDraft;

/** Which resting draft to discard: the stitch draft of a thread, or the new-thread draft. */
export type DraftKey = { kind: "stitch"; threadId: string } | { kind: "new-thread" };

export type ClientState = {
  /** false until the client has loaded real state (e.g. after hydration); don't 404 or show empty states before */
  ready: boolean;
  me: Me | null;
  threads: Thread[];
  notifications: Notification[];
  /** invites I have sent, one per writer per thread; absent until the client reports them */
  sentInvites?: { threadId: string; penName: string }[];
  seed: string;
  /** One-line meaning of today's seed (idea 6), or null when the client has none. Optional while clients grow into it. */
  seedGloss?: string | null;
  /**
   * Today's line for this reader's language shard (daily line round, WP0):
   * the unfinished opening every reader of the shard shares for one local
   * spool day. Null (or absent, on clients that grow into it) hides the
   * line card. `date` is the local spool day the line belongs to.
   */
  dailyLine?: DailyLine | null;
  /**
   * My lifecycle email preferences (plan 21, D-54), or null signed
   * out. Optional while clients grow into it; the preference centre
   * reads it through `getEmailPreferences` and this snapshot mirror.
   */
  emailPreferences?: EmailPreferences | null;
  /** Drafts resting on this device, newest last. Optional while clients grow into it. */
  drafts?: Draft[];
  /** ISO time of the last state update from the source of truth. Don't tick it locally; format relative times from it. */
  now: string;
  /**
   * The effective "languages I read" for this reader, signed in or not
   * (primary subtags; [] = all languages). Feeds and search threads are
   * filtered by it unless a search asks for all languages.
   */
  readLanguages: string[];
  /**
   * No bulk `publicStatsSnapshot` map (privacy F7): one writer's frozen
   * public numbers are fetched per profile via
   * `StitchedClient.getPublicStats`, never shipped for every writer in
   * every snapshot.
   * The daily snapshot itself (round 3, decision 6) is computed at the
   * start of the UTC day over data created before that boundary, never
   * live, so timing cannot reveal anonymous authorship.
   */
  /**
   * Prototype stand-in for the open-feed rotation secret (privacy F20):
   * a random per-day key, never derived from the reader's account id or
   * pen name, rotated daily by the sim. A real backend must keep this
   * secret server-side and return already-ordered feed ids instead of
   * shipping the key (see docs/PRIVACY.md).
   */
  feedRotationKey?: string;
};

/**
 * One shard's line for one local spool day (daily line round, WP0). The
 * text is resolved from the shard's line table by `id`; threads store the
 * id only, never a copy of the words.
 */
export type DailyLine = {
  id: string;
  text: string;
  /** local spool day (YYYY-MM-DD) this line is today's line for */
  date: string;
  /** BCP-47 primary subtag of the shard table the line came from */
  lang: string;
};

/**
 * One reveal-wall card (daily line round, WP0): words only. No byline,
 * time, count, colour, or owner ever crosses this projection — the wall
 * must not be usable to correlate a continuation with its writer.
 */
export type DailyWallCard = {
  threadId: string;
  text: string;
};

/** Quiet public counts for one writer: named work only, frozen at `asOf` (a UTC date). */
export type PublicStats = {
  threadsStitched: number;
  keptCount: number;
  /** the UTC date (YYYY-MM-DD) the snapshot was computed at the start of */
  asOf: string;
};

/**
 * My own counts, live, including anonymous work (only I ever see these).
 * `anonymousStitches` is null when recent auth is absent — never a
 * fabricated 0; signed out it is null in both arms.
 */
export type MyStats = {
  threadsStitched: number;
  keptCount: number;
  anonymousStitches: number | null;
  namedStitches: number;
};

/** One stitch of a feed card's bounded visible slice, in thread order. */
export type FeedCardStitch = {
  id: string;
  /** The stitch this one continues (strands round, ST0); null for the opening. */
  parentStitchId: string | null;
  text: string;
  signature: Signature;
  penName: string | null;
  isMine: boolean;
  /** Null for anonymous stitches and for marks hidden by stewards. */
  handMarkId: string | null;
  /** The hand's first-appearance colour rank (0–5) over the full visible thread. */
  colorSeq: number;
};

/**
 * A feed/profile/search projection (D-34): counts, snippets and a
 * visible-stitch slice over the per-viewer visible set, assembled by
 * `feedCardForThread` in rules.ts. Re-exported from
 * `@/data/feed-card`, which owns the page/cursor types beside it.
 * No keep count, no rank, no owner field ever appears on a card.
 */
export type FeedCard = {
  id: string;
  form: Form;
  title: string | null;
  lang: string;
  seed: string | null;
  tags: string[];
  /**
   * The daily line this thread opened on (D-50, plan 18 backend
   * support), or null for an ordinary thread. The head words are
   * resolved from the shard line table at serve time, never stored
   * on the thread, and never counted in stitch/word/char counts.
   */
  dailyLineId: string | null;
  /** Head words for `dailyLineId` at serve time; null when headless. */
  dailyLineHead: string | null;
  /**
   * Strands round (ST0, D-52): every strand of the thread in creation
   * order, as served on the whole thread. The card itself shows the
   * default strand (rules §11): `visibleStitches` is that strand's
   * bounded slice and `stitchCount`/`wordCount`/`charCount` count
   * that strand's path only, so "+ N more" reads within the strand
   * shown. `handCount` stays a whole-thread count over the visible
   * set, as the meta line's hands are per thread (rules §6). An
   * unsplit thread has one strand and counts exactly as before.
   */
  strands: StrandRef[];
  /** How many strands the thread has split into (1 when unsplit). */
  strandCount: number;
  /**
   * The default strand's end stitch (rules §9: the strand with the
   * most recent visible stitch), or null when no stitch is visible.
   * The reading page's `?s=<endStitchId>` names the same end.
   */
  defaultStrandEndId: string | null;
  /** Stitches on the default strand's path (strands round, ST0). */
  stitchCount: number;
  wordCount: number;
  charCount: number;
  handCount: number;
  knottedAt: string | null;
  lastStitchAt: string;
  lastSnippet: string | null;
  openingSnippet: string | null;
  bucket: OpenBucket;
  visibleStitches: FeedCardStitch[];
};

export type SearchScope = "all" | "writers" | "tags" | "threads";

export type SearchQuery = {
  q: string;
  /**
   * Which groups to search. A leading `#` or `@` in `q` wins over this
   * field; see the StitchedClient contract (code#13).
   */
  scope?: SearchScope;
  /** show threads in every language, ignoring readLanguages */
  allLanguages?: boolean;
  /**
   * Cap per result group (default 20; fractional values floor, values
   * ≤ 0 give empty groups, a non-finite value falls back to the default).
   */
  limit?: number;
};

/**
 * One search thread row (v2, D-36): the card carries the thread, and a
 * windowed snippet carries the match. `matchedStitchId` is present
 * only when the matched stitch was signed named and is visible to this
 * reader (the byline lookup); it is absent — the key omitted, never
 * null — for anonymous matches and title/tag-only matches, so a search
 * cannot be turned into a bulk oracle over anonymous stitches. There
 * is no thread count anywhere in search results.
 */
export type SearchThreadResult = {
  card: FeedCard;
  /**
   * A window of the matching words (match ± a few words, never the whole
   * stitch), highlighted by `ranges` (code-unit spans into `text`) —
   * null when only a title or tag matched.
   */
  snippet: { text: string; ranges: [number, number][] } | null;
  matchedStitchId?: string;
};

export type SearchResults = {
  writers: { penName: string; handMark: HandMark | null }[];
  /** Matching tags only: no counts anywhere in the contract (privacy F9). */
  tags: { tag: string }[];
  threads: SearchThreadResult[];
};

export type WriterProfile = {
  penName: string;
  isMe: boolean;
  isFollowing: boolean;
  /**
   * Feed cards for threads with at least one NAMED stitch by this pen
   * name, newest named stitch first (deliberate break from whole
   * threads, D-34): anonymous stitches never appear as profile rows.
   */
  threads: FeedCard[];
  namedStitchCount: number;
  /** the writer's current hand mark, if any */
  handMark: HandMark | null;
  /**
   * The writer's own note for readers, resting under the pen name,
   * or null when they keep none. Absent on older payloads; visitors
   * simply see nothing.
   */
  profileNote?: string | null;
  /**
   * The daily public snapshot (named work only) for this one writer,
   * fetched per profile (privacy F7), or null when none exists. Never
   * live counts, and never a bulk map over every writer.
   */
  publicStats: PublicStats | null;
};
