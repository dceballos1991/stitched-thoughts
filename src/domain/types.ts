export type Form = "story" | "poem" | "lyric" | "fragment";
export type Signature = "named" | "anonymous";

/** An opaque id for one writer within one thread. Stable inside a thread, unrelated across threads. */
export type HandId = string;

export type Stitch = {
  id: string;
  threadId: string;
  hand: HandId;
  signature: Signature;
  /** null when anonymous */
  penName: string | null;
  isMine: boolean;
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
  following: string[];
  keeps: string[];
  blockedHands: { threadId: string; hand: HandId }[];
};

export type Notification = {
  id: string;
  kind: "stitched" | "knotted" | "invited";
  threadId: string;
  /** stitched: the stitcher (null if anonymous); invited: who invited you; knotted: null */
  penName: string | null;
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
};
