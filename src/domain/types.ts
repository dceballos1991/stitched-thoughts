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
  /** in order; stitches[0] is the opening */
  stitches: Stitch[];
};

export type Me = {
  id: string;
  penName: string;
  /** local dates (YYYY-MM-DD) with at least one published stitch */
  keptDates: string[];
  /** words published today (local day of `ClientState.now`) */
  wordsUsedToday: number;
  lastSignature: Signature | null;
  handMark?: HandMark | null;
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

export type Notification = {
  id: string;
  kind: "stitched" | "knotted" | "invited";
  threadId: string;
  /** stitched: the stitcher (null if anonymous); invited: who invited you; knotted: null */
  penName: string | null;
  /** stitched: the stitch that arrived, so the bell can quote and land on it. Absent on older notices. */
  stitchId?: string;
  createdAt: string;
  read: boolean;
};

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

/** My own counts, live, including anonymous work (only I ever see these). */
export type MyStats = {
  threadsStitched: number;
  keptCount: number;
  anonymousStitches: number;
  namedStitches: number;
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
 * One search thread row: only what the row renders (privacy F3).
 * No full thread, no stitches, no hand ids, no rank, no exact times,
 * and no matched-stitch id — so a search cannot be turned into a bulk
 * oracle over anonymous stitches. `byline` is set only when the matched
 * stitch itself was signed named and is visible to this reader.
 */
export type SearchThreadResult = {
  threadId: string;
  /** The thread title, or the opening words when it has none. */
  heading: string;
  form: Form;
  lang: string;
  tags: string[];
  /**
   * A window of the matching words (match ± a few words, never the whole
   * stitch), highlighted by `ranges` (code-unit spans into `text`) —
   * null when only a title or tag matched.
   */
  snippet: { text: string; ranges: [number, number][] } | null;
  /** The matched stitch's pen name when it was signed named; otherwise null. */
  byline: string | null;
  /** The UTC date (YYYY-MM-DD) the thread opened; times are coarsened to the day. */
  day: string;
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
  /** threads with at least one NAMED stitch by this pen name, newest stitch first. Anonymous stitches never appear. */
  threads: Thread[];
  namedStitchCount: number;
  /** the writer's current hand mark, if any */
  handMark: HandMark | null;
  /**
   * The daily public snapshot (named work only) for this one writer,
   * fetched per profile (privacy F7), or null when none exists. Never
   * live counts, and never a bulk map over every writer.
   */
  publicStats: PublicStats | null;
};
