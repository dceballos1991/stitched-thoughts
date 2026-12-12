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

export type ClientState = {
  /** false until the client has loaded real state (e.g. after hydration); don't 404 or show empty states before */
  ready: boolean;
  me: Me | null;
  threads: Thread[];
  notifications: Notification[];
  seed: string;
  /** ISO time of the last state update from the source of truth. Don't tick it locally; format relative times from it. */
  now: string;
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
};
