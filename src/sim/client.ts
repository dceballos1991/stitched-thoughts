// Fake in-memory StitchedClient for local testing. Deleted with src/sim one day.
import type { StitchedClient } from "@/data/client";
import { StitchedError } from "@/data/errors";
import type { ClientState, DailyLine, DailyWallCard, Draft, DraftKey, EmailPreferences, Form, HandId, HandMark, InviteCandidate, Me, Notification, PublicStats, Signature, Stitch, Thread } from "@/domain/types";
import {
  DAILY_WALL_MAX,
  DEFAULT_EMAIL_PREFERENCES,
  MAX_CONTINUATIONS_PER_STITCH,
  MAX_STITCHES_PER_HAND,
  MAX_STRANDS_PER_THREAD,
  STITCH_MAX_GRAPHEMES,
  TAG_MAX,
  THREAD_MAX_STITCHES,
  THREAD_MAX_WORDS,
  browserReadLanguages,
  canAddStitch,
  canInvite,
  canKnot,
  childrenMap,
  countForText,
  countWords,
  dailyLineShard,
  defaultStrand,
  deriveStrands,
  descendantStitches,
  detectLanguage,
  feedCardForThread,
  followingFeed,
  hasForbiddenControls,
  inviteCandidates as inviteCandidatesForThread,
  isFull,
  knottedFeed,
  localDate,
  LIMITS,
  myStats as computeMyStats,
  normalizePenName,
  normalizeProfileNote,
  normalizeReadLanguages,
  normalizeTag,
  openFeed,
  penNameSkeleton,
  profileNoteProblem,
  primaryLanguageSubtag,
  publicStats as computePublicStats,
  signupCadence,
  spoolLeftToday,
  strandOf,
  strandPaths,
  threadUnits,
  validatePenName,
  validateTags,
  validateTitle,
  visibleStitches,
  writerProfile,
} from "@/domain/rules";
import type { Tier1Result } from "@/lib/moderation/moderate";
import { truncateToMinute } from "@/lib/time";
import {
  SIM_FAKE_MODEL,
  SIM_PROMPT_VERSION,
  emptySimModerationState,
  fakeModerator,
  fakeTier2,
  moderateSimAtWrite,
  simScreenFlags,
  type SimModerationState,
  type SimWriteOutcome,
} from "./moderator";
import { getSearchIndex, runSearch, suggestTagsFromThreads } from "./search";
import { computePrivateStats } from "./private-stats";
import { fakeHandMarkFor } from "./fake-marks";
import { SEED_THREADS, type SeedThread } from "./seed/threads";
import { WRITERS } from "./seed/writers";
import { SEED_WORDS } from "./seed/seeds";
import { SEED_GLOSSES } from "./seed/glosses";
import { INCOMING, OPENINGS } from "./seed/incoming";
import { dailyLineForDate, resolveDailyLine } from "./seed/daily-lines";
import { normalizeSimEmailPreferences } from "./letters";

export const SIM_STORAGE_KEY = "st-sim-v8";
export const SIM_BACKUP_KEY = "st-sim-v8-backup";
export const SIM_QUARANTINE_KEY = "st-sim-v8-quarantine";

/**
 * The keys v4–v7 payloads actually live under (code#3): a pre-upgrade
 * browser holds `st-sim-v7`…`st-sim-v4` (+ backups), never the v8
 * keys, so the loader reads them as a fallback chain and clears them
 * once a legacy payload has been re-persisted as v8.
 */
const LEGACY_STORAGE_KEYS = [
  "st-sim-v7",
  "st-sim-v7-backup",
  "st-sim-v7-quarantine",
  "st-sim-v6",
  "st-sim-v6-backup",
  "st-sim-v6-quarantine",
  "st-sim-v5",
  "st-sim-v5-backup",
  "st-sim-v5-quarantine",
  "st-sim-v4",
  "st-sim-v4-backup",
  "st-sim-v4-quarantine",
] as const;

/** Stored-list caps (perf#14/perf#15): nothing in the sim grows forever. */
export const MAX_NOTIFICATIONS = 100;
export const MAX_SENT_INVITES = 100;
export const MAX_THREADS = 400;
/** Resting drafts kept per device (idea 2): newest fifty, quietly. */
export const MAX_DRAFTS = 50;

/** Quiet persistence notices for the host to toast (perf#2/perf#3). */
export type SimPersistenceNotice = "save-failed" | "recovered-backup" | "reseeded";

export type SimClient = Omit<StitchedClient, "saveDraft" | "discardDraft"> & {
  /** The simulator implements resting drafts (idea 2); the base seam keeps them optional while other clients grow into them. */
  saveDraft(draft: Draft): Promise<void>;
  discardDraft(key: DraftKey): Promise<void>;
  /** The simulator implements the per-profile public-stats fetch (privacy F7). */
  getPublicStats(penName: string): Promise<PublicStats | null>;
  /** The simulator implements the reveal wall (daily line round, WP0): words-only cards, stable per-viewer-per-day shuffle. */
  getDailyWall(lineId: string): Promise<DailyWallCard[]>;
  /** Plan 21 WP-S: preferences persisted with the sim state, per writer. */
  getEmailPreferences(): Promise<EmailPreferences>;
  setEmailPreferences(prefs: EmailPreferences): Promise<void>;
  hydrate(): void;
  /** Pre-build the search index on idle (perf item 5); search rebuilds lazily if a commit lands first. */
  warmSearchIndex(): void;
  dispose(): void;
  reset(): void;
  setPersistenceHandler(handler: ((notice: SimPersistenceNotice) => void) | null): void;
  signInRandom(): Promise<void>;
  setAutoActivity(on: boolean): void;
  isAutoActivityOn(): boolean;
  stitchLatestMineNow(): boolean;
  /** Strands (ST0): someone stitches the maximal seed thread while the reader writes, so their next publish collides (`thread-moved`). */
  stitchWhileIWriteNow(): boolean;
  stitchOpenedThreadNow(): boolean;
  inviteMeNow(): boolean;
  newThreadArrivesNow(): boolean;
  knotRandomOpenThreadImIn(): boolean;
  giveWritingHistory(): void;
  skipToTomorrow(): void;
  skipDayWithoutWriting(): void;
  refillSpool(): void;
};

/**
 * Pen names for the tester who signs in from the simulator panel.
 * Deliberately separate from WRITERS: a tester name must never match a seed
 * author, or the tester's snapshot would claim that author's seed stitches
 * as their own. client.test.ts guards the two lists staying disjoint.
 */
export const TESTER_PEN_NAMES: string[] = [
  "aster vale",
  "nell harbor",
  "tova lindqvist",
  "emmett rowe",
  "sana iqbal",
  "felix arden",
  "louisa penn",
  "karim haddad",
  "ines duarte",
  "walter brook",
  "mina castellan",
  "oscar bevins",
  "greta solberg",
  "hugh marlow",
  "adia mensah",
  "silas crowther",
  "nora quill",
  "ben armitage",
  "clara vinter",
  "joanna reef",
];

export function randomPenName(except?: string | null): string {
  const pool = TESTER_PEN_NAMES.filter((name) => name !== except);
  const list = pool.length > 0 ? pool : TESTER_PEN_NAMES;
  return list[Math.floor(Math.random() * list.length)] ?? TESTER_PEN_NAMES[0] ?? "quiet_writer";
}

// ---------- internal state: stitches carry their owning pen name ----------

/*
 * Hand marks are stored once per writer+version in `handMarks` and pinned
 * by reference (perf#7): internal stitches and `me` carry a ref, never a
 * copy. Snapshots resolve refs back to the full mark for the UI.
 */
type InternalStitch = Omit<Stitch, "handMark"> & {
  ownerPenName?: string | null;
  handMarkRef?: string | null;
  /** AI moderation quarantine/hide stamps (plan 20, WP-E): internal only,
   * never served — snapshots filter stamped stitches out entirely. */
  hiddenAt?: string | null;
  quarantinedAt?: string | null;
};
type InternalMe = Omit<Me, "handMark"> & { handMarkRef?: string | null };
/* Stored threads never carry the head words: `dailyLineHead` is derived
   from the line table at serve time (see `dailyLineHeadFor`), so copies
   cannot drift and a past day's head still resolves. Strands are the
   same (ST0): `Thread.strands` derives from parent links here plus
   `knottedStrandEndIds`, the end stitches whose strand knotted while
   the thread stayed open, and is never stored. Internal threads also
   carry `keptByMe` for shape compatibility with the domain helpers;
   snapshots always recompute it from the reader's keeps, so the stored
   value is never read. */
type InternalThread = Omit<Thread, "stitches" | "dailyLineHead" | "strands"> & {
  stitches: InternalStitch[];
  /** Stable seed identity (seedmerge): present on seed threads only, never served in a snapshot. */
  seedKey?: string;
  knottedStrandEndIds?: string[];
  /** Quarantined opening: thread hidden with its stitch (plan 20). */
  hiddenAt?: string | null;
};
type InternalState = Omit<ClientState, "threads" | "me"> & {
  threads: InternalThread[];
  me: InternalMe | null;
  handMarks: Record<string, HandMark>;
  /** stitch ids already reported this browser session; a second report is refused */
  reportedStitchIds: string[];
  /**
   * Drafts resting on this device (idea 2), keyed per identity
   * (privacy F11): owner key is the writer's account id, or
   * "signed-out". A snapshot only ever carries the current owner's
   * bucket, so one identity's drafts are never offered to another.
   */
  draftsByOwner: Record<string, Draft[]>;
  /** who kept each thread, by pen name (round 3): feeds the frozen rank and the quiet counts */
  keepsBy: Record<string, string[]>;
  /**
   * The daily public-stats snapshot (F5): recomputed only at the UTC
   * boundary, over data created before it, and held server-side in the
   * sim. Clients fetch one writer at a time (F7); this map never
   * enters a snapshot.
   */
  publicStatsSnapshot: Record<string, PublicStats>;
  /** the UTC date (YYYY-MM-DD) the snapshot above was computed for */
  publicStatsAsOf: string;
  /**
   * The opaque ordering signal frozen alongside the daily snapshot
   * (F4): recomputed only at the boundary, bucketed before use, and
   * never present in any snapshot or search payload.
   */
  frozenRanks: Record<string, number>;
  /**
   * Publish idempotency ledger (plan 04): clientMutationId -> the
   * stitch or thread it already published, so a retry returns the
   * existing row with no double spool debit. Internal only.
   */
  mutationIds: Record<string, string>;
  /** Random per-day open-feed rotation secret (F20); never derived from any identity. */
  feedRotationKey: string;
  /** The local day the rotation secret above belongs to. */
  feedRotationDay: string;
  /** Fake AI moderation records (plan 20, WP-E), shaped like the real
   * tables' projections; vanish with src/sim. */
  moderation: SimModerationState;
  /**
   * Other writers' profile notes by pen name (wave 8), seeded from
   * the seed writers; my own note rides my InternalMe and mirrors
   * into this map on save so my profile page reads one way.
   */
  profileNotes: Record<string, string>;
};

type Identity = {
  me: Me;
  notifications: Notification[];
  day: string;
  /** WP-S: this writer's lifecycle preferences, restored at sign-in. */
  emailPreferences?: EmailPreferences;
};

type SentInvite = { threadId: string; penName: string; invitedBy: string; at: string };

type StoredSim = {
  version: 8;
  state: InternalState;
  seq: number;
  dayOffsetDays: number;
  autoActivity: boolean;
  identities: Record<string, Identity>;
  openingsIndex: number;
  invites: SentInvite[];
  /** WP-S: lifecycle preferences by pen name (legacy payloads read {}). */
  emailPreferencesByPenName: Record<string, EmailPreferences>;
};

const BLOCK_MESSAGES: Record<string, string> = {
  "signed-out": "signed out",
  knotted: "thread is knotted",
  "twice-in-row": "cannot add a stitch twice in a row",
  "max-per-hand": "already two stitches by this hand in this thread",
  "no-words": "no words left today",
  "strand-limit": "this thread already has three strands",
  "continuation-limit": "that stitch already continues two ways",
};

const FORMS: Form[] = ["story", "poem", "lyric", "fragment"];

// ---------- date helpers (local calendar days) ----------

function formatLocalDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function minuteKey(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${formatLocalDate(date)}T${hh}:${mm}`;
}

function shiftLocalDate(dateStr: string, deltaDays: number): string {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  return formatLocalDate(new Date(year, month - 1, day + deltaDays));
}

/** FNV-1a hash, for the wall's stable per-viewer-per-day shuffle (ruling T3). */
function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function seedForDate(date: Date): string {
  if (SEED_WORDS.length === 0) return "";
  const dayIndex = Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000,
  );
  const index = ((dayIndex % SEED_WORDS.length) + SEED_WORDS.length) % SEED_WORDS.length;
  return SEED_WORDS[index] ?? "";
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Snapshot threads hide ownership and derive isMine for the signed-in
 * identity. Anonymous stitches never carry a hand mark in a snapshot —
 * not even a field — whatever internal state (or crafted storage) holds.
 */
/** Resolve a mark reference to its stored mark (a copy), or null. */
function resolveMark(internal: InternalState, ref: string | null | undefined): HandMark | null {
  if (!ref) return null;
  const mark = internal.handMarks[ref];
  return mark ? clone(mark) : null;
}

function snapshotMe(internal: InternalState): Me | null {
  if (internal.me === null) return null;
  const { handMarkRef, ...rest } = internal.me;
  return {
    ...clone(rest),
    // Stored identities from before the contract freeze gain the
    // required fields on the way out: a sim sign-in is a claimed pen
    // name, and the word pool they spent is their wordsUsedToday.
    claimed: rest.claimed ?? true,
    spoolByUnit: rest.spoolByUnit ?? { word: rest.wordsUsedToday ?? 0, char: 0 },
    handMark: resolveMark(internal, handMarkRef),
    profileNote: rest.profileNote ?? null,
  };
}

/** A recent line: the first six counted words, folded, ellipsis when cut. */
function recentLineOf(text: string): string {
  const trimmed = text.trim();
  const hasMore = countWords(trimmed) > 6;
  let counted = 0;
  let cut = trimmed;
  for (const match of trimmed.matchAll(/\S+/gu)) {
    if (!/[\p{L}\p{N}]/u.test(match[0])) continue;
    counted += 1;
    if (counted === 6) {
      cut = trimmed.slice(0, (match.index ?? 0) + match[0].length);
      break;
    }
  }
  const folded = cut.replace(/\s+/gu, " ").trim();
  return hasMore ? `${folded.replace(/[.!?,;:]+\s*$/u, "")}...` : folded;
}

/** Minute-truncated ISO stamp for every event time the sim mints (R8). */
function stampIso(iso: string): string {
  return truncateToMinute(new Date(iso)).toISOString();
}

/** The UTC calendar date of an ISO instant, or "" when unparsable. */
function utcDateOf(iso: string): string {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : "";
}

/**
 * A random opaque id (privacy F15): never sequential, never derived
 * from a counter, so ids reveal no global creation counts and cannot
 * be enumerated.
 */
function randomId(prefix: string): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `${prefix}-${uuid}`;
  let noise = "";
  for (let i = 0; i < 16; i += 1) {
    noise += Math.floor(Math.random() * 16).toString(16);
  }
  return `${prefix}-${noise}`;
}

/** The draft bucket key for an identity (privacy F11). */
function draftOwnerKey(me: InternalMe | null): string {
  return me === null ? "signed-out" : me.id;
}

/** The current owner's resting drafts in an internal state. */
function ownerDrafts(internal: InternalState): Draft[] {
  return internal.draftsByOwner?.[draftOwnerKey(internal.me)] ?? [];
}

/**
 * The opaque ordering signal (round 3, decision 8): keeps, continuations
 * and recency, blended. Server-internal only (privacy F4): computed
 * into the frozen map at the daily boundary, bucketed before it may
 * order search, and never present in any payload.
 */
function threadRankFrom(
  keeps: number,
  continuations: number,
  lastAtIso: string,
  atIso: string,
): number {
  const lastAt = Date.parse(lastAtIso);
  const at = Date.parse(atIso);
  const ageHours =
    Number.isFinite(lastAt) && Number.isFinite(at)
      ? Math.max(0, (at - lastAt) / 3_600_000)
      : 24 * 7;
  const recency = Math.max(0, 1 - ageHours / 168);
  return keeps * 3 + Math.max(0, continuations) * 2 + recency * 2;
}

/** The UTC boundary instant a snapshot labelled `asOf` is frozen at. */
function boundaryStartIso(asOf: string): string {
  return `${asOf}T00:00:00.000Z`;
}

/**
 * Threads as they stood at the boundary: only stitches created before
 * it (privacy F5). Keeps carry no timestamps in the sim, so they are
 * counted as of the boundary job's run — a real backend must cut keeps
 * off by event time too (docs/PRIVACY.md, F5).
 */
function threadsBeforeBoundary(
  threads: readonly InternalThread[],
  boundaryIso: string,
): InternalThread[] {
  const cutoff = Date.parse(boundaryIso);
  return threads.map((thread) => ({
    ...thread,
    ...(thread.hiddenAt ? { hiddenAt: thread.hiddenAt } : {}),
    stitches: thread.stitches.filter((stitch) => {
      if (!isServedStitch(stitch)) return false;
      const at = Date.parse(stitch.createdAt);
      return Number.isFinite(at) && at < cutoff;
    }),
  }));
}

/**
 * The daily public-stats snapshot for every pen name with named work,
 * frozen at the UTC boundary instant: only data created before it
 * counts, whenever the job happens to run (privacy F5).
 */
function computeStatsSnapshot(
  threads: readonly InternalThread[],
  keepsBy: Record<string, string[]>,
  asOf: string,
): Record<string, PublicStats> {
  const frozen = threadsBeforeBoundary(threads, boundaryStartIso(asOf));
  const names = new Set<string>();
  for (const thread of frozen) {
    for (const stitch of thread.stitches) {
      if (stitch.signature === "named" && stitch.penName !== null) {
        names.add(stitch.penName);
      }
    }
  }
  const snapshot: Record<string, PublicStats> = {};
  for (const penName of names) {
    const stats = computePublicStats(frozen.map(serveThread), penName, keepsBy, asOf);
    if (stats.threadsStitched > 0) snapshot[penName] = stats;
  }
  return snapshot;
}

/**
 * Frozen per-thread ordering signals at the boundary (privacy F4):
 * the same freeze as the public numbers, so a same-day keep or stitch
 * cannot move search order before the boundary.
 */
function computeFrozenRanks(
  threads: readonly InternalThread[],
  keepsBy: Record<string, string[]>,
  asOf: string,
): Record<string, number> {
  const boundary = boundaryStartIso(asOf);
  const frozen = threadsBeforeBoundary(threads, boundary);
  const ranks: Record<string, number> = {};
  for (const thread of frozen) {
    const last = thread.stitches[thread.stitches.length - 1];
    ranks[thread.id] = threadRankFrom(
      keepsBy?.[thread.id]?.length ?? 0,
      Math.max(0, thread.stitches.length - 1),
      last?.createdAt ?? thread.createdAt,
      boundary,
    );
  }
  return ranks;
}

/**
 * Today's line for this reader's shard (daily line round, WP0): first
 * language read, else the browser's, else English — resolved fresh from
 * the internal clock on every snapshot, never stored on the state, so
 * the line turns over silently at local midnight like the seed.
 */
function dailyLineForInternal(internal: InternalState): DailyLine | null {
  const shard = dailyLineShard(internal.readLanguages ?? [], browserReadLanguages());
  return dailyLineForDate(localDate(internal.now), shard);
}

/** The head words a stored line id resolves to, or null when headless. */
function dailyLineHeadFor(thread: InternalThread): string | null {
  return resolveDailyLine(thread.dailyLineId)?.text ?? null;
}

/** A stitch is served only while neither hidden nor quarantined (plan 20). */
function isServedStitch(stitch: InternalStitch): boolean {
  return !stitch.hiddenAt && !stitch.quarantinedAt;
}

/** Whether one strand path is at its cap (ST0; rules §4/§5) — the sim's mirror of the domain rule. */
function pathAtCap(path: readonly { text: string }[]): boolean {
  if (path.length >= THREAD_MAX_STITCHES) return true;
  const holder = { stitches: path };
  return (
    threadUnits(holder, "word") >= LIMITS.word.thread ||
    threadUnits(holder, "char") >= LIMITS.char.thread
  );
}

/** Record every capped strand's end as knotted (a strand knots at its cap, rules §5). */
function markCapKnottedEnds(thread: InternalThread): void {
  const capped = strandPaths(thread)
    .filter((path) => pathAtCap(path))
    .flatMap((path) => {
      const end = path[path.length - 1];
      return end === undefined ? [] : [end.id];
    });
  if (capped.length === 0) return;
  thread.knottedStrandEndIds = [...new Set([...(thread.knottedStrandEndIds ?? []), ...capped])];
}

/** A stored thread as the domain rules read it: head and strands derived, never stored. */
function serveThread(thread: InternalThread): Thread {
  const { knottedStrandEndIds, hiddenAt, seedKey, ...rest } = thread;
  void hiddenAt;
  void seedKey;
  const served = thread.stitches.filter(isServedStitch);
  return {
    ...rest,
    dailyLineHead: dailyLineHeadFor(thread),
    strands: deriveStrands({ ...rest, stitches: served }, knottedStrandEndIds ?? []),
    stitches: served,
  };
}

function toSnapshot(
  internal: InternalState,
  sentInvites: ClientState["sentInvites"] = [],
): ClientState {
  return {
    ready: internal.ready,
    me: snapshotMe(internal),
    readLanguages: [...(internal.readLanguages ?? [])],
    // No bulk public-stats map (privacy F7) and no rank (F4): neither
    // ever enters a snapshot. Drafts are the current owner's bucket
    // only (F11).
    feedRotationKey: internal.feedRotationKey ?? "",
    threads: internal.threads.filter((thread) => !thread.hiddenAt).map((thread) => ({
      id: thread.id,
      form: thread.form,
      title: thread.title,
      seed: thread.seed,
      tags: [...(thread.tags ?? [])],
      lang: thread.lang ?? "und",
      dailyLineId: thread.dailyLineId ?? null,
      /* Derived at serve time (integration round): the head words for
         this thread's line id, every day alike, never stored. */
      dailyLineHead: dailyLineHeadFor(thread),
      // No rank on snapshot threads (code#14): the opaque ordering
      // signal stays inside the client; search reads its own rank map.
      createdAt: thread.createdAt,
      knottedAt: thread.knottedAt,
      keptByMe: internal.me !== null && internal.me.keeps.includes(thread.id),
      /* Strands (ST0): derived from parent links plus the per-strand
         knot store, exactly as the head derives from its line id.
         Moderation-struck stitches are filtered first (plan 20), so
         strands derive over the served subset like every projection. */
      strands: deriveStrands(
        { ...thread, stitches: thread.stitches.filter(isServedStitch) },
        thread.knottedStrandEndIds ?? [],
      ),
      stitches: thread.stitches.filter(isServedStitch).map((stitch) => {
        const base = {
          id: stitch.id,
          threadId: stitch.threadId,
          hand: stitch.hand,
          signature: stitch.signature,
          penName: stitch.penName,
          isMine: internal.me !== null && stitch.ownerPenName === internal.me.penName,
          text: stitch.text,
          createdAt: stitch.createdAt,
          parentStitchId: stitch.parentStitchId,
        };
        if (stitch.signature === "anonymous") {
          return base;
        }
        return {
          ...base,
          handMark: resolveMark(internal, stitch.handMarkRef),
        };
      }),
    })),
    notifications: clone(internal.notifications),
    sentInvites: clone(sentInvites ?? []),
    seed: internal.seed,
    seedGloss: SEED_GLOSSES[internal.seed] ?? null,
    dailyLine: dailyLineForInternal(internal),
    drafts: clone(ownerDrafts(internal)),
    now: internal.now,
  };
}

/**
 * Snapshot-shaped threads for search only (code#8): the same anonymity
 * projection as toSnapshot — anonymous stitches carry no pen name and
 * no hand mark field — but without cloning notifications, drafts or
 * marks for the whole corpus. Marks are shared references here;
 * runSearch copies writer marks out and the client copies the marks
 * on returned thread rows, so nothing internal escapes by reference.
 */
function searchThreads(internal: InternalState): Thread[] {
  const myName = internal.me?.penName ?? null;
  return internal.threads.map((thread) => ({
    id: thread.id,
    form: thread.form,
    title: thread.title,
    seed: thread.seed,
    tags: [...(thread.tags ?? [])],
    lang: thread.lang ?? "und",
    dailyLineId: thread.dailyLineId ?? null,
    dailyLineHead: dailyLineHeadFor(thread),
    createdAt: thread.createdAt,
    knottedAt: thread.knottedAt,
    keptByMe: internal.me !== null && internal.me.keeps.includes(thread.id),
    strands: deriveStrands(
      { ...thread, stitches: thread.stitches.filter(isServedStitch) },
      thread.knottedStrandEndIds ?? [],
    ),
    stitches: thread.stitches.filter(isServedStitch).map((stitch) => {
      const base: Stitch = {
        id: stitch.id,
        threadId: stitch.threadId,
        hand: stitch.hand,
        signature: stitch.signature,
        penName: stitch.signature === "anonymous" ? null : stitch.penName,
        isMine: myName !== null && stitch.ownerPenName === myName,
        text: stitch.text,
        createdAt: stitch.createdAt,
        parentStitchId: stitch.parentStitchId,
      };
      if (stitch.signature === "anonymous") {
        return base;
      }
      const ref = stitch.handMarkRef;
      return { ...base, handMark: ref ? (internal.handMarks[ref] ?? null) : null };
    }),
  }));
}

// ---------- seed state ----------

/** A pen name as a deterministic id slug (ruling R9). */
function writerSlug(penName: string): string {
  const slug = penName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "writer" : slug;
}

/**
 * One seed thread as a fresh world builds it: deterministic ids
 * (ruling R9 — thread, stitch and hand ids derive from the seedKey
 * and stitch index, so a shared link to seeded content resolves in
 * any browser; runtime-created content keeps random ids, privacy
 * F15), timestamps relative to `now`, cap-knotted strands recorded.
 * Shared by the fresh seed and by seed-merge on hydrate, so a merged
 * seed is indistinguishable in shape from one the visitor started
 * with.
 */
function buildSeedThread(
  seedThread: SeedThread,
  now: Date,
  handMarks: Record<string, HandMark>,
): InternalThread {
    const threadId = `thread-seed-${seedThread.seedKey}`;
    const handByWriter = new Map<string, HandId>();
    let cursor = now.getTime() - seedThread.openedHoursAgo * 3_600_000;
    // Strands (ST0): ids are minted up front so a stitch can name the
    // stitch it continues (`parentIndex`; absent = the previous stitch,
    // the opening continues none).
    const stitchIds = seedThread.stitches.map(
      (_, stitchIndex) => `stitch-seed-${seedThread.seedKey}-${stitchIndex}`,
    );
    const stitches: InternalStitch[] = seedThread.stitches.map((seedStitch, stitchIndex) => {
      cursor += seedStitch.minutesAfterPrevious * 60_000;
      let hand = handByWriter.get(seedStitch.by);
      if (hand === undefined) {
        hand = `hand-seed-${seedThread.seedKey}-${writerSlug(seedStitch.by)}`;
        handByWriter.set(seedStitch.by, hand);
      }
      const signature: Signature = seedStitch.anonymous ? "anonymous" : "named";
      const fakeMark = signature === "named" ? fakeHandMarkFor(seedStitch.by) : null;
      if (fakeMark !== null && handMarks[fakeMark.id] === undefined) {
        handMarks[fakeMark.id] = fakeMark;
      }
      return {
        id: stitchIds[stitchIndex] ?? randomId("stitch"),
        threadId,
        hand,
        signature,
        penName: seedStitch.anonymous ? null : seedStitch.by,
        isMine: false,
        handMarkRef: fakeMark?.id ?? null,
        ownerPenName: seedStitch.by,
        text: seedStitch.text,
        createdAt: truncateToMinute(new Date(cursor)).toISOString(),
        parentStitchId:
          stitchIndex === 0
            ? null
            : seedStitch.parentIndex !== undefined
              ? (stitchIds[seedStitch.parentIndex] ?? null)
              : (stitchIds[stitchIndex - 1] ?? null),
      };
    });
    const thread: InternalThread = {
      id: threadId,
      seedKey: seedThread.seedKey,
      form: seedThread.form,
      title: seedThread.title,
      seed: null,
      tags: [...seedThread.tags],
      lang: seedThread.lang ?? detectLanguage(stitches[0]?.text ?? ""),
      dailyLineId: null,
      createdAt: stitches[0]?.createdAt ?? truncateToMinute(now).toISOString(),
      knottedAt: null,
      keptByMe: false,
      knottedStrandEndIds: (seedThread.knottedStrandIndexes ?? []).flatMap((index) => {
        const id = stitchIds[index];
        return id === undefined ? [] : [id];
      }),
      stitches,
    };
    // A strand at its cap knotted while the seed was growing; a seed
    // knotted outright (or full on every strand) knots the thread.
    markCapKnottedEnds(thread);
    if (seedThread.knotted || isFull(thread)) {
      thread.knottedAt = stitches[stitches.length - 1]?.createdAt ?? thread.createdAt;
    }
    return thread;
}

/** The seeded writers' profile notes by pen name (wave 8). */
function seededProfileNotes(): Record<string, string> {
  const notes: Record<string, string> = {};
  for (const writer of WRITERS) {
    if (writer.note !== undefined) {
      notes[writer.penName] = writer.note;
    }
  }
  return notes;
}

function buildSeedState(now: Date): InternalState {
  const handMarks: Record<string, HandMark> = {};
  const threads: InternalThread[] = SEED_THREADS.map((seedThread) =>
    buildSeedThread(seedThread, now, handMarks),
  );
  // Today's seed strip is never empty: the first three open seed threads and
  // the first knotted one belong to today's seed word at build time.
  const todaySeed = seedForDate(now);
  let openSeedCount = 0;
  let knottedSeedAssigned = false;
  for (const thread of threads) {
    if (thread.knottedAt === null && !isFull(thread) && openSeedCount < 3) {
      thread.seed = todaySeed;
      openSeedCount += 1;
    } else if (thread.knottedAt !== null && !knottedSeedAssigned) {
      thread.seed = todaySeed;
      knottedSeedAssigned = true;
    }
  }
  // The wall is never empty on day one (daily line round, WP0): the
  // first four open English seed threads stand as continuations of
  // today's line, their opening stitches reading as stitch one under
  // the head. Ambient arrivals add more through the day.
  const seedLine = dailyLineForDate(formatLocalDate(now), "en");
  if (seedLine !== null) {
    let lineAssigned = 0;
    for (const thread of threads) {
      if (lineAssigned >= 4) break;
      if (thread.knottedAt === null && !isFull(thread) && thread.lang === "en") {
        thread.dailyLineId = seedLine.id;
        lineAssigned += 1;
      }
    }
  }
  // Seeded keeps (round 3): a few fellow writers have kept each thread,
  // deterministically, so rank and the quiet counts have believable grist.
  const keepsBy: Record<string, string[]> = {};
  threads.forEach((thread, threadIndex) => {
    const keepers: string[] = [];
    const count = (threadIndex * 7) % 5;
    for (let k = 0; k < count; k += 1) {
      const name = WRITERS[(threadIndex * 5 + k * 3 + 1) % WRITERS.length]?.penName;
      if (name !== undefined && !keepers.includes(name)) keepers.push(name);
    }
    keepsBy[thread.id] = keepers;
  });
  const asOf = utcDateOf(now.toISOString());
  return {
    ready: false,
    me: null,
    threads,
    notifications: [],
    seed: todaySeed,
    now: now.toISOString(),
    // The server snapshot carries no reader preference; the browser
    // default lands at hydrate (see browserReadLanguages).
    readLanguages: [],
    handMarks,
    reportedStitchIds: [],
    draftsByOwner: {},
    keepsBy,
    publicStatsSnapshot: computeStatsSnapshot(threads, keepsBy, asOf),
    publicStatsAsOf: asOf,
    frozenRanks: computeFrozenRanks(threads, keepsBy, asOf),
    mutationIds: {},
    profileNotes: seededProfileNotes(),
    feedRotationKey: randomId("feedrot"),
    feedRotationDay: localDate(now.toISOString()),
    moderation: emptySimModerationState(),
  };
}

// The browser default (decision 3) comes from the domain helper (code#10):
// one browserReadLanguages for the sim and the /me control alike.

// Fixed epoch for the server snapshot, so server and first client render agree.
const SERVER_EPOCH = new Date(2026, 0, 15, 12, 0, 0);
let serverInternal: InternalState | null = null;
let serverSnapshot: ClientState | null = null;
function getServerInternal(): InternalState {
  if (serverInternal === null) {
    serverInternal = buildSeedState(SERVER_EPOCH);
  }
  return serverInternal;
}
function getServerState(): ClientState {
  if (serverSnapshot === null) {
    serverSnapshot = toSnapshot(getServerInternal());
  }
  return serverSnapshot;
}

// ---------- persisted shape validation ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Light shape check for a hand mark arriving from storage (ours or crafted). */
function isHandMarkShape(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.width === "number" &&
    typeof value.height === "number" &&
    Array.isArray(value.strokes)
  );
}

// ---------- hand mark validation ----------

const HAND_MARK_MAX_STROKES = 6;
const HAND_MARK_MAX_SERIALIZED_BYTES = 12 * 1024;
const HAND_MARK_MIN_WIDTH = 10;
const HAND_MARK_MIN_HEIGHT = 5;
const HAND_MARK_MAX_SIDE = 2000;
const HAND_MARK_MAX_ASPECT = 20;

/**
 * A drawn hand mark must be a sensible, bounded drawing: at most six
 * outline strokes inside a sane box, at most 12 KB serialised. Every
 * validation failure is "invalid-hand-mark" (R13) — never "too-long",
 * "unknown" or "not-allowed" for a mark the validator rejected.
 * Clearing (null) is always allowed.
 */
function validateHandMarkInput(mark: Omit<HandMark, "id" | "createdAt">): void {
  const fail = (message: string): never => {
    throw new StitchedError("invalid-hand-mark", message);
  };
  if (!isRecord(mark)) fail("hand mark must be an object");
  const { width, height, strokes } = mark;
  if (
    typeof width !== "number" ||
    !Number.isFinite(width) ||
    width < HAND_MARK_MIN_WIDTH ||
    width > HAND_MARK_MAX_SIDE
  ) {
    fail("hand mark box width is out of range");
  }
  if (
    typeof height !== "number" ||
    !Number.isFinite(height) ||
    height < HAND_MARK_MIN_HEIGHT ||
    height > HAND_MARK_MAX_SIDE
  ) {
    fail("hand mark box height is out of range");
  }
  if (width / height > HAND_MARK_MAX_ASPECT || height / width > HAND_MARK_MAX_ASPECT) {
    fail("hand mark box shape is out of range");
  }
  if (!Array.isArray(strokes) || strokes.length < 1 || strokes.length > HAND_MARK_MAX_STROKES) {
    fail(`a hand mark has between 1 and ${HAND_MARK_MAX_STROKES} strokes`);
  }
  for (const stroke of strokes) {
    if (!Array.isArray(stroke) || stroke.length < 6 || stroke.length % 2 !== 0) {
      fail("each hand mark stroke needs at least three outline points");
    }
    for (let i = 0; i < stroke.length; i += 1) {
      const value = stroke[i];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail("hand mark points must be finite numbers");
      }
      const limit = i % 2 === 0 ? width : height;
      if (value < -0.05 || value > limit + 0.05) {
        fail("hand mark points must lie inside its box");
      }
    }
  }
  let serializedBytes: number;
  try {
    serializedBytes = new TextEncoder().encode(JSON.stringify(mark)).length;
  } catch {
    return fail("hand mark cannot be serialised");
  }
  if (serializedBytes > HAND_MARK_MAX_SERIALIZED_BYTES) {
    fail("hand mark is too large");
  }
}

/**
 * The seed a stored thread is (seedmerge): by its stable `seedKey` when
 * the stored state carries one, else by title — the fallback for states
 * saved before the key existed. Untitled seeds have no title to fall
 * back on, so they match on their opening words, which never change.
 */
function seedForStoredThread(thread: {
  seedKey?: unknown;
  title?: unknown;
  stitches?: unknown;
}): SeedThread | undefined {
  if (typeof thread.seedKey === "string" && thread.seedKey !== "") {
    const byKey = SEED_THREADS.find((seed) => seed.seedKey === thread.seedKey);
    if (byKey !== undefined) return byKey;
  }
  if (typeof thread.title === "string" && thread.title !== "") {
    const byTitle = SEED_THREADS.find((seed) => seed.title === thread.title);
    if (byTitle !== undefined) return byTitle;
  }
  const first = Array.isArray(thread.stitches) ? thread.stitches[0] : undefined;
  const openingText =
    isRecord(first) && typeof first.text === "string" ? first.text : null;
  if (openingText !== null) {
    return SEED_THREADS.find(
      (seed) => seed.title === null && seed.stitches[0]?.text === openingText,
    );
  }
  return undefined;
}

/**
 * Seed-merge on hydrate (seedmerge): a returning browser whose stored
 * world predates a seed thread never gained it — migration upgrades the
 * threads it has, it does not add new ones. Every seed the stored state
 * lacks is built exactly as a fresh world builds it (timestamps relative
 * to `now`) and appended; threads already present are untouched apart
 * from a backfilled `seedKey`. Hidden threads count as present, so a
 * seed the visitor's state hides is never resurrected. Returns whether
 * anything was added. The caller persists afterwards.
 */
function mergeMissingSeedThreads(target: InternalState, now: Date): boolean {
  let added = false;
  SEED_THREADS.forEach((seedThread, seedIndex) => {
    const existing = target.threads.find(
      (thread) => seedForStoredThread(thread) === seedThread,
    );
    if (existing !== undefined) {
      if (existing.seedKey === undefined) existing.seedKey = seedThread.seedKey;
      return;
    }
    const built = buildSeedThread(seedThread, now, target.handMarks);
    target.threads.push(built);
    if (target.keepsBy !== undefined && target.keepsBy[built.id] === undefined) {
      const keepers: string[] = [];
      const count = (seedIndex * 7) % 5;
      for (let k = 0; k < count; k += 1) {
        const name = WRITERS[(seedIndex * 5 + k * 3 + 1) % WRITERS.length]?.penName;
        if (name !== undefined && !keepers.includes(name)) keepers.push(name);
      }
      target.keepsBy[built.id] = keepers;
    }
    added = true;
  });
  return added;
}

/**
 * Normalise a stored state (v5 by-reference, or v4 with a full mark copy
 * embedded in every stitch) to the v5 internal shape: embedded marks are
 * registered once in the store and stitches keep only the reference.
 */
function migrateState(raw: unknown): InternalState | null {
  if (!isRecord(raw)) return null;
  const store: Record<string, HandMark> = {};
  let migratedSeq = 0;
  const registerEmbedded = (mark: unknown): string | null => {
    if (!isHandMarkShape(mark)) return null;
    const candidate = mark as HandMark;
    const id =
      typeof candidate.id === "string" && candidate.id !== ""
        ? candidate.id
        : `handmark-migrated-${(migratedSeq += 1)}`;
    if (store[id] === undefined) {
      store[id] = { ...clone(candidate), id };
    }
    return id;
  };
  if (isRecord(raw.handMarks)) {
    for (const [id, mark] of Object.entries(raw.handMarks)) {
      if (isHandMarkShape(mark)) {
        store[id] = clone(mark) as HandMark;
      }
    }
  }
  if (!Array.isArray(raw.threads)) return null;
  const threads = raw.threads.map((thread) => {
    if (!isRecord(thread) || !Array.isArray(thread.stitches)) return thread;
    // Round 3 (v6): threads gain tags and a language. Older states open
    // untagged, in the language detected from their opening stitch.
    // Whatever a stored payload carries is normalised like the open path
    // (code#12): tags through normalizeTag, de-duplicated and capped;
    // language reduced to its primary subtag, or re-detected when the
    // stored value holds no usable primary. A corrupt payload therefore
    // loads contract-shaped instead of leaking hostile values onward.
    const opening = thread.stitches[0];
    const openingText =
      isRecord(opening) && typeof opening.text === "string" ? opening.text : "";
    const tags: string[] = [];
    const seenTags = new Set<string>();
    if (Array.isArray(thread.tags)) {
      for (const rawTag of thread.tags) {
        if (typeof rawTag !== "string") continue;
        const tag = normalizeTag(rawTag);
        if (tag === null || seenTags.has(tag)) continue;
        if (tags.length >= TAG_MAX) break;
        seenTags.add(tag);
        tags.push(tag);
      }
    }
    const langPrimary =
      typeof thread.lang === "string" ? primaryLanguageSubtag(thread.lang) : "";
    const lang = langPrimary !== "" ? langPrimary : detectLanguage(openingText);
    // Daily line round (v7): threads gain the id of the line they were
    // opened on. Older states open headless; a stored id that no longer
    // resolves against the shard tables is dropped to null, never kept
    // as a dangling reference.
    const resolvedLine = resolveDailyLine(thread.dailyLineId);
    /* The head words are derived at serve time and never stored: any
       stored copy a hostile or older payload carries is dropped here,
       so the snapshot alone decides what a head reads. Strands
       (v8, ST0) derive the same way: a stored `strands` projection is
       dropped, parent links are backfilled below, and the per-strand
       knot store keeps only ids that are still strand ends. */
    const storedThread = { ...thread };
    delete storedThread.dailyLineHead;
    delete storedThread.strands;
    const rawStitches: unknown[] = thread.stitches;
    const stitchIdAt = (index: number): string | null => {
      const entry = rawStitches[index];
      return isRecord(entry) && typeof entry.id === "string" ? entry.id : null;
    };
    const stitches = rawStitches.map((stitch, index) => {
      if (!isRecord(stitch)) return stitch;
      const { handMark, ...rest } = stitch;
      const embedded = registerEmbedded(handMark);
      // Pre-strand payloads carry no parent: backfill the linear chain
      // (previous stitch). A recorded parent survives only when it
      // names an earlier stitch of this thread; the opening has none.
      const recordedParent =
        typeof rest.parentStitchId === "string" ? rest.parentStitchId : null;
      const earlierIds = new Set(
        rawStitches.slice(0, index).flatMap((entry) => {
          const id = isRecord(entry) && typeof entry.id === "string" ? entry.id : null;
          return id === null ? [] : [id];
        }),
      );
      const parentStitchId =
        index === 0
          ? null
          : recordedParent !== null && earlierIds.has(recordedParent)
            ? recordedParent
            : stitchIdAt(index - 1);
      return {
        ...rest,
        parentStitchId,
        handMarkRef: embedded ?? (typeof rest.handMarkRef === "string" ? rest.handMarkRef : null),
      };
    });
    const parentIds = new Set(
      stitches.flatMap((entry) =>
        isRecord(entry) && typeof entry.parentStitchId === "string" ? [entry.parentStitchId] : [],
      ),
    );
    const knottedStrandEndIds = (Array.isArray(thread.knottedStrandEndIds)
      ? thread.knottedStrandEndIds.filter((entry): entry is string => typeof entry === "string")
      : []
    ).filter((id) => {
      const exists = stitches.some((entry) => isRecord(entry) && entry.id === id);
      return exists && !parentIds.has(id);
    });
    return {
      ...storedThread,
      // Seed-merge (seedmerge): a seed thread recognised by key, title
      // or opening words carries its stable key from now on, so the
      // next hydrate matches it by key alone. Other threads keep
      // whatever (if anything) they arrived with.
      seedKey:
        seedForStoredThread(thread)?.seedKey ??
        (typeof thread.seedKey === "string" ? thread.seedKey : undefined),
      tags,
      lang,
      dailyLineId: resolvedLine !== null ? resolvedLine.id : null,
      knottedStrandEndIds,
      stitches,
    };
  });
  let me: unknown = raw.me ?? null;
  if (isRecord(me)) {
    const { handMark, ...rest } = me;
    const embedded = registerEmbedded(handMark);
    me = {
      ...rest,
      // Contract freeze (plan 04): pre-freeze identities backfill the
      // required fields — claimed, and the per-unit spool seeded from
      // the word pool they had spent.
      claimed: typeof rest.claimed === "boolean" ? rest.claimed : true,
      spoolByUnit: isRecord(rest.spoolByUnit)
        ? {
            word: typeof rest.spoolByUnit.word === "number" ? rest.spoolByUnit.word : 0,
            char: typeof rest.spoolByUnit.char === "number" ? rest.spoolByUnit.char : 0,
          }
        : {
            word: typeof rest.wordsUsedToday === "number" ? rest.wordsUsedToday : 0,
            char: 0,
          },
      // Round 3 (v6): older identities read every language until they choose.
      readLanguages: normalizeReadLanguages(
        Array.isArray(rest.readLanguages)
          ? rest.readLanguages.filter((lang): lang is string => typeof lang === "string")
          : [],
      ),
      handMarkRef: embedded ?? (typeof rest.handMarkRef === "string" ? rest.handMarkRef : null),
    };
  }
  const reportedStitchIds = Array.isArray(raw.reportedStitchIds)
    ? raw.reportedStitchIds.filter((entry): entry is string => typeof entry === "string")
    : [];
  // Drafts are newer than the stored shape: older payloads rest none.
  // Per-identity buckets (privacy F11): a legacy flat list lands in its
  // owner's bucket (the migrated identity, else signed-out), never in
  // front of a different identity.
  const legacyDrafts = Array.isArray(raw.drafts) ? (clone(raw.drafts) as Draft[]) : [];
  const draftsByOwner: Record<string, Draft[]> = isRecord(raw.draftsByOwner)
    ? (clone(raw.draftsByOwner) as Record<string, Draft[]>)
    : {};
  if (legacyDrafts.length > 0) {
    const owner =
      isRecord(me) && typeof me.id === "string" && me.id !== "" ? me.id : "signed-out";
    draftsByOwner[owner] = [...(draftsByOwner[owner] ?? []), ...legacyDrafts];
  }
  const frozenRanks: Record<string, number> = isRecord(raw.frozenRanks)
    ? (clone(raw.frozenRanks) as Record<string, number>)
    : {};
  const feedRotationKey = typeof raw.feedRotationKey === "string" ? raw.feedRotationKey : "";
  const feedRotationDay =
    typeof raw.feedRotationDay === "string" ? raw.feedRotationDay : "";
  // Round 3 (v6): the effective reader list, keeps, and the stats snapshot.
  // Missing pieces start empty; the snapshot recomputes at the next snap
  // because its asOf no longer matches today.
  const readLanguages = normalizeReadLanguages(
    Array.isArray(raw.readLanguages)
      ? raw.readLanguages.filter((lang): lang is string => typeof lang === "string")
      : isRecord(me) && Array.isArray(me.readLanguages)
        ? (me.readLanguages as string[])
        : [],
  );
  const keepsBy: Record<string, string[]> = {};
  if (isRecord(raw.keepsBy)) {
    for (const [threadId, keepers] of Object.entries(raw.keepsBy)) {
      if (Array.isArray(keepers)) {
        keepsBy[threadId] = keepers.filter((name): name is string => typeof name === "string");
      }
    }
  }
  // Code#11: pre-v6 payloads never stored who kept what, only my own
  // keeps. Reconstruct that recoverable subset (my pen name on every
  // thread I kept) so my keeps still count toward the writers I kept
  // and this thread's rank at the snapshot boundary; other writers'
  // kept counts genuinely restart at the upgrade (CONCEPT.md says so).
  if (isRecord(me) && typeof me.penName === "string" && Array.isArray(me.keeps)) {
    for (const threadId of me.keeps) {
      if (typeof threadId !== "string" || threadId === "") continue;
      const keepers = keepsBy[threadId] ?? [];
      if (!keepers.includes(me.penName)) {
        keepsBy[threadId] = [...keepers, me.penName];
      }
    }
  }
  const publicStatsSnapshot = isRecord(raw.publicStatsSnapshot)
    ? (clone(raw.publicStatsSnapshot) as Record<string, PublicStats>)
    : {};
  const publicStatsAsOf =
    typeof raw.publicStatsAsOf === "string" ? raw.publicStatsAsOf : "";
  const mutationIds: Record<string, string> = {};
  if (isRecord(raw.mutationIds)) {
    for (const [key, value] of Object.entries(raw.mutationIds)) {
      if (typeof value === "string") mutationIds[key] = value;
    }
  }
  return {
    ...raw,
    threads,
    me,
    readLanguages,
    handMarks: store,
    reportedStitchIds,
    draftsByOwner,
    keepsBy,
    publicStatsSnapshot,
    publicStatsAsOf,
    frozenRanks,
    mutationIds,
    feedRotationKey,
    feedRotationDay,
    // Fake moderation records (plan 20, WP-E): older payloads rest none.
    moderation:
      isRecord(raw.moderation) &&
      Array.isArray(raw.moderation.attempts) &&
      Array.isArray(raw.moderation.verdicts) &&
      Array.isArray(raw.moderation.jobs)
        ? (clone(raw.moderation) as SimModerationState)
        : emptySimModerationState(),
    // Profile notes (wave 8): older payloads gain the seeded notes.
    profileNotes: isRecord(raw.profileNotes)
      ? (clone(raw.profileNotes) as Record<string, string>)
      : seededProfileNotes(),
  } as InternalState;
}

/** Drop the oldest notifications first (read ones before unread) down to `keep`. */
function pruneNotificationList(list: Notification[], keep: number): Notification[] {
  if (list.length <= keep) return list;
  let excess = list.length - keep;
  const read = list.filter((entry) => entry.read);
  const unread = list.filter((entry) => !entry.read);
  const dropRead = Math.min(read.length, excess);
  excess -= dropRead;
  const kept = new Set<Notification>([...read.slice(dropRead), ...unread.slice(excess)]);
  return list.filter((entry) => kept.has(entry));
}

/**
 * Remove up to `count` oldest knotted threads that hold none of my stitches
 * and are not kept by me, with their notifications. Returns whether any went.
 */
function pruneThreadsFrom(target: InternalState, count: number): boolean {
  const myName = target.me?.penName ?? null;
  const keepIds = new Set(target.me?.keeps ?? []);
  const candidates = target.threads
    .filter(
      (thread) =>
        thread.knottedAt !== null &&
        !keepIds.has(thread.id) &&
        !(myName !== null && thread.stitches.some((stitch) => stitch.ownerPenName === myName)),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const drop = candidates.slice(0, count);
  if (drop.length === 0) return false;
  const dropIds = new Set(drop.map((thread) => thread.id));
  target.threads = target.threads.filter((thread) => !dropIds.has(thread.id));
  target.notifications = target.notifications.filter((entry) => !dropIds.has(entry.threadId));
  if (target.me !== null && target.me.lastReadStitchIds !== undefined) {
    const reads = { ...target.me.lastReadStitchIds };
    for (const id of dropIds) {
      delete reads[id];
    }
    target.me.lastReadStitchIds = reads;
  }
  if (target.keepsBy !== undefined) {
    for (const id of dropIds) {
      delete target.keepsBy[id];
    }
  }
  // A draft resting in a pruned thread rests nowhere: let it go quietly
  // (in every identity's bucket, privacy F11).
  for (const owner of Object.keys(target.draftsByOwner ?? {})) {
    target.draftsByOwner[owner] = (target.draftsByOwner[owner] ?? []).filter(
      (draft) => draft.kind !== "stitch" || !dropIds.has(draft.threadId),
    );
  }
  return true;
}

// ---------- resting drafts (idea 2) ----------

function draftKeyOf(draft: Draft): DraftKey {
  return draft.kind === "stitch" ? { kind: "stitch", threadId: draft.threadId } : { kind: "new-thread" };
}

function draftMatchesKey(draft: Draft, key: DraftKey): boolean {
  if (key.kind === "new-thread") return draft.kind === "new-thread";
  return draft.kind === "stitch" && draft.threadId === key.threadId;
}

/** An empty draft rests nothing: blank words and nothing else chosen yet (code#1: tags, language and pending tag text count too). */
function draftIsEmpty(draft: Draft): boolean {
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

function sameDraftContent(a: Draft, b: Draft): boolean {
  if (a.kind !== b.kind || a.text !== b.text || a.signature !== b.signature) return false;
  if (a.kind === "stitch" && b.kind === "stitch") return a.threadId === b.threadId;
  if (a.kind === "new-thread" && b.kind === "new-thread") {
    const aTags = a.tags ?? [];
    const bTags = b.tags ?? [];
    return (
      a.form === b.form &&
      a.title === b.title &&
      aTags.length === bTags.length &&
      aTags.every((tag, index) => tag === bTags[index]) &&
      (a.lang ?? null) === (b.lang ?? null) &&
      (a.dailyLineId ?? null) === (b.dailyLineId ?? null) &&
      (a.tagInput ?? "") === (b.tagInput ?? "")
    );
  }
  return false;
}

function isValidState(value: unknown): value is InternalState {
  if (!isRecord(value)) return false;
  if (typeof value.now !== "string" || typeof value.ready !== "boolean") return false;
  if (!Array.isArray(value.notifications) || !Array.isArray(value.threads)) return false;
  const me = value.me;
  if (me !== null) {
    if (!isRecord(me) || typeof me.penName !== "string") return false;
    if (!Array.isArray(me.keptDates) || !Array.isArray(me.blockedHands)) return false;
    if (!Array.isArray(me.following) || !Array.isArray(me.keeps)) return false;
    if (
      me.handMarkRef !== undefined &&
      me.handMarkRef !== null &&
      typeof me.handMarkRef !== "string"
    ) {
      return false;
    }
    if (me.lastReadStitchIds !== undefined) {
      if (!isRecord(me.lastReadStitchIds)) return false;
      for (const [threadId, stitchId] of Object.entries(me.lastReadStitchIds)) {
        if (threadId === "" || typeof stitchId !== "string" || stitchId === "") return false;
      }
    }
    if (
      me.readLanguages !== undefined &&
      (!Array.isArray(me.readLanguages) ||
        me.readLanguages.some((entry) => typeof entry !== "string"))
    ) {
      return false;
    }
  }
  if (
    value.readLanguages !== undefined &&
    (!Array.isArray(value.readLanguages) ||
      value.readLanguages.some((entry) => typeof entry !== "string"))
  ) {
    return false;
  }
  if (value.keepsBy !== undefined) {
    if (!isRecord(value.keepsBy)) return false;
    for (const keepers of Object.values(value.keepsBy)) {
      if (!Array.isArray(keepers) || keepers.some((entry) => typeof entry !== "string")) {
        return false;
      }
    }
  }
  if (value.publicStatsSnapshot !== undefined && !isRecord(value.publicStatsSnapshot)) {
    return false;
  }
  if (
    value.publicStatsAsOf !== undefined &&
    typeof value.publicStatsAsOf !== "string"
  ) {
    return false;
  }
  if (
    value.reportedStitchIds !== undefined &&
    (!Array.isArray(value.reportedStitchIds) ||
      value.reportedStitchIds.some((entry) => typeof entry !== "string"))
  ) {
    return false;
  }
  if (value.drafts !== undefined) {
    if (!Array.isArray(value.drafts)) return false;
    for (const draft of value.drafts) {
      if (!isRecord(draft) || typeof draft.text !== "string") return false;
      if (draft.kind === "stitch" && typeof draft.threadId !== "string") return false;
      if (draft.kind !== "stitch" && draft.kind !== "new-thread") return false;
      if (
        draft.dailyLineId !== undefined &&
        draft.dailyLineId !== null &&
        typeof draft.dailyLineId !== "string"
      ) {
        return false;
      }
    }
  }
  if (value.dailyLine !== undefined && value.dailyLine !== null) {
    if (!isRecord(value.dailyLine)) return false;
    if (
      typeof value.dailyLine.id !== "string" ||
      typeof value.dailyLine.text !== "string" ||
      typeof value.dailyLine.date !== "string" ||
      typeof value.dailyLine.lang !== "string"
    ) {
      return false;
    }
  }
  if (value.draftsByOwner !== undefined) {
    if (!isRecord(value.draftsByOwner)) return false;
    for (const bucket of Object.values(value.draftsByOwner)) {
      if (!Array.isArray(bucket)) return false;
      for (const draft of bucket) {
        if (!isRecord(draft) || typeof draft.text !== "string") return false;
        if (draft.kind === "stitch" && typeof draft.threadId !== "string") return false;
        if (draft.kind !== "stitch" && draft.kind !== "new-thread") return false;
        if (
          draft.dailyLineId !== undefined &&
          draft.dailyLineId !== null &&
          typeof draft.dailyLineId !== "string"
        ) {
          return false;
        }
      }
    }
  }
  if (value.frozenRanks !== undefined) {
    if (!isRecord(value.frozenRanks)) return false;
    for (const rank of Object.values(value.frozenRanks)) {
      if (typeof rank !== "number" || !Number.isFinite(rank)) return false;
    }
  }
  if (
    value.feedRotationKey !== undefined &&
    typeof value.feedRotationKey !== "string"
  ) {
    return false;
  }
  if (
    value.feedRotationDay !== undefined &&
    typeof value.feedRotationDay !== "string"
  ) {
    return false;
  }
  if (!isRecord(value.handMarks)) return false;
  for (const mark of Object.values(value.handMarks)) {
    if (!isHandMarkShape(mark)) return false;
  }
  for (const thread of value.threads) {
    if (!isRecord(thread) || !Array.isArray(thread.stitches)) return false;
    if (thread.seed !== null && typeof thread.seed !== "string") return false;
    if (thread.seedKey !== undefined && typeof thread.seedKey !== "string") return false;
    if (thread.tags !== undefined) {
      if (!Array.isArray(thread.tags) || thread.tags.some((entry) => typeof entry !== "string")) {
        return false;
      }
      // Migrated state is normalised before validation (code#12), so a
      // payload that still fails the strict tag contract goes the
      // backup/reseed way rather than into the snapshot.
      if (!validateTags(thread.tags).ok) return false;
    }
    if (
      thread.lang !== undefined &&
      (typeof thread.lang !== "string" ||
        (thread.lang !== "" && primaryLanguageSubtag(thread.lang) !== thread.lang))
    ) {
      return false;
    }
    if (
      thread.dailyLineId !== undefined &&
      thread.dailyLineId !== null &&
      typeof thread.dailyLineId !== "string"
    ) {
      return false;
    }
    if (
      thread.knottedStrandEndIds !== undefined &&
      (!Array.isArray(thread.knottedStrandEndIds) ||
        thread.knottedStrandEndIds.some((entry) => typeof entry !== "string"))
    ) {
      return false;
    }
    for (const stitch of thread.stitches) {
      if (!isRecord(stitch)) return false;
      if (typeof stitch.id !== "string" || typeof stitch.hand !== "string") return false;
      if (typeof stitch.text !== "string") return false;
      if (
        stitch.handMarkRef !== undefined &&
        stitch.handMarkRef !== null &&
        typeof stitch.handMarkRef !== "string"
      ) {
        return false;
      }
      // Strands (v8): migrated state always carries a parent link;
      // anything else is not a shape this version writes.
      if (stitch.parentStitchId !== null && typeof stitch.parentStitchId !== "string") {
        return false;
      }
    }
  }
  if (
    !isRecord(value.moderation) ||
    !Array.isArray(value.moderation.attempts) ||
    !Array.isArray(value.moderation.verdicts) ||
    !Array.isArray(value.moderation.jobs)
  ) {
    return false;
  }
  return true;
}

export function createSimClient(): SimClient {
  let state: InternalState = clone(getServerInternal());
  let snapshot: ClientState = getServerState();
  // Search projection epoch (perf item 1): bumped by commit/emit and
  // by moderation settling (which flips stitch visibility in place),
  // so the cached search projection + fold index rebuild only when
  // the corpus actually changes — never per keystroke.
  let searchEpoch = 0;
  let searchCache: { epoch: number; threads: Thread[] } | null = null;
  let seq = 1;
  let dayOffsetDays = 0;
  let autoActivity = true;
  let hydrated = false;
  let identities: Record<string, Identity> = {};
  let openingsIndex = 0;
  let sentInvites: SentInvite[] = [];
  // Plan 21 WP-S: lifecycle preferences persist with the sim state,
  // keyed by pen name; the closure value is the signed-in writer's.
  let emailPreferences: EmailPreferences = { ...DEFAULT_EMAIL_PREFERENCES };
  let emailPreferencesByPenName: Record<string, EmailPreferences> = {};
  /**
   * The daily snapshot boundary (decision 6; privacy F5): public
   * numbers and the frozen rank map recompute only when the UTC day
   * of `now` rolls over, and always over data created before that
   * boundary instant — so the first commit after midnight, whenever
   * it happens, cannot land its own work in the new day's numbers,
   * and a same-day stitch or keep cannot move search order early
   * (F4). Shared by snap and search (code#8) so neither clones to roll
   * the day over.
   */
  const ensureDailySnapshot = (target: InternalState): void => {
    const asOf = utcDateOf(target.now);
    if (
      asOf !== "" &&
      (target.publicStatsAsOf !== asOf ||
        target.frozenRanks === undefined ||
        target.frozenRanks === null)
    ) {
      target.publicStatsSnapshot = computeStatsSnapshot(
        target.threads,
        target.keepsBy ?? {},
        asOf,
      );
      target.frozenRanks = computeFrozenRanks(
        target.threads,
        target.keepsBy ?? {},
        asOf,
      );
      target.publicStatsAsOf = asOf;
    }
  };
  /**
   * The open-feed rotation secret (privacy F20): random, rotated at
   * local midnight, never derived from any identity. (Prototype: the
   * key rides the snapshot so the pure openFeed can hash with it; a
   * backend keeps it server-side and returns ordered ids.)
   */
  const ensureFeedRotation = (target: InternalState): void => {
    const day = localDate(target.now);
    if (target.feedRotationDay !== day || !target.feedRotationKey) {
      target.feedRotationKey = randomId("feedrot");
      target.feedRotationDay = day;
    }
  };
  /**
   * Fake AI tier-2 settling (plan 20, WP-E): pending holds/quarantines
   * settle synchronously at the next read after publish (the sim has
   * no cron; determinism beats realism). Publish commits suppress it
   * so a quarantined stitch stays unpublished until that next read.
   */
  let settleSuppressed = false;
  let settling = false;
  function settleModeration(target: InternalState): void {
    if (settling || settleSuppressed) return;
    target.moderation ??= emptySimModerationState();
    const moderation = target.moderation;
    if (
      !moderation.jobs.some((job) => job.status === "pending") &&
      !(moderation.secondReads ?? []).some((entry) => entry.status === "pending")
    ) {
      return;
    }
    // Settling flips stitch visibility in place (below): any cached
    // search projection/index is stale from here on (perf item 1).
    searchEpoch += 1;
    settling = true;
    try {
      for (const job of moderation.jobs) {
        if (job.status !== "pending") continue;
        let ownerThread: InternalThread | undefined;
        let stitch: InternalStitch | undefined;
        for (const thread of target.threads) {
          const found = thread.stitches.find((entry) => entry.id === job.stitchId);
          if (found) {
            ownerThread = thread;
            stitch = found;
            break;
          }
        }
        if (!ownerThread || !stitch) continue; // partial snapshot target: leave pending
        const payloadStitches = ownerThread.stitches.filter(
          (entry) => entry.id === stitch.id || isServedStitch(entry),
        );
        const handNumber = new Map<string, number>();
        for (const entry of payloadStitches) {
          if (!handNumber.has(entry.hand)) handNumber.set(entry.hand, handNumber.size + 1);
        }
        const prior = [...moderation.verdicts]
          .reverse()
          .find((verdict) => verdict.stitchId === stitch.id && verdict.tier === 1);
        const result = fakeTier2({
          candidateText: stitch.text,
          thread: payloadStitches.map((entry) => ({
            hand: handNumber.get(entry.hand) ?? 1,
            text: entry.text,
          })),
          form: ownerThread.form,
          priorTier1: prior
            ? ({
                verdict: prior.verdict,
                reason: prior.reason,
                confidence: prior.confidence ?? 0,
              } as Tier1Result)
            : null,
          reportSummary: target.reportedStitchIds?.includes(stitch.id)
            ? { highestTier: "established", weightedCount: 1 }
            : null,
        });
        const verdictId = randomId("modverdict");
        moderation.verdicts = [
          ...moderation.verdicts,
          {
            id: verdictId,
            stitchId: stitch.id,
            tier: 2 as const,
            verdict: result.verdict,
            reason: result.reason,
            confidence: result.confidence,
            model: SIM_FAKE_MODEL,
            promptVersion: SIM_PROMPT_VERSION,
            mode: "enforce" as const,
            createdAt: stampIso(target.now),
          },
        ].slice(-500);
        job.status = "done";
        job.verdictId = verdictId;
        if (result.verdict === "keep") {
          stitch.hiddenAt = null;
          stitch.quarantinedAt = null;
          if (ownerThread.stitches[0]?.id === stitch.id) {
            ownerThread.hiddenAt = null;
          }
        } else if (result.verdict === "hide") {
          stitch.hiddenAt = stampIso(target.now);
          stitch.quarantinedAt = null;
          if (ownerThread.stitches[0]?.id === stitch.id) {
            ownerThread.hiddenAt = stampIso(target.now);
          }
          if (target.me !== null && stitch.ownerPenName === target.me.penName) {
            pushNotification(target, "moderation", ownerThread.id, null, stitch.id);
          }
        }
      }
      // Consented second reads settle here too (plan 20): the fake
      // tier 2 reads the submitted words against the thread; the
      // writer gets the category bell row, never the words back.
      for (const secondRead of moderation.secondReads ?? []) {
        if (secondRead.status !== "pending") continue;
        const thread = target.threads.find((entry) => entry.id === secondRead.threadId);
        const served = thread
          ? thread.stitches.filter(isServedStitch)
          : [];
        const handNumber = new Map<string, number>();
        for (const entry of served) {
          if (!handNumber.has(entry.hand)) handNumber.set(entry.hand, handNumber.size + 1);
        }
        const result = fakeTier2({
          candidateText: secondRead.text,
          thread: served.map((entry) => ({
            hand: handNumber.get(entry.hand) ?? 1,
            text: entry.text,
          })),
          form: secondRead.form,
          priorTier1: null,
          reportSummary: null,
        });
        const verdictId = randomId("modverdict");
        moderation.verdicts = [
          ...moderation.verdicts,
          {
            id: verdictId,
            stitchId: secondRead.id,
            tier: 2 as const,
            verdict: result.verdict,
            reason: result.reason,
            confidence: result.confidence,
            model: SIM_FAKE_MODEL,
            promptVersion: SIM_PROMPT_VERSION,
            mode: "enforce" as const,
            createdAt: stampIso(target.now),
          },
        ].slice(-500);
        secondRead.status = "done";
        if (target.me !== null) {
          const category =
            result.verdict === "keep"
              ? "second-read-kept"
              : result.reason === "spam" || result.reason === "near-duplicate"
                ? "spam-repeat"
                : result.reason === "graphic-sexual"
                  ? "graphic"
                  : result.reason === "legal-floor"
                    ? "legal-dox"
                    : "not-writing";
          target.notifications = pruneNotificationList(
            [
              ...target.notifications,
              {
                id: randomId("notif"),
                kind: "moderation" as const,
                threadId: secondRead.threadId,
                penName: null,
                moderationCategory: category,
                createdAt: stampIso(target.now),
                read: false,
              },
            ],
            MAX_NOTIFICATIONS,
          );
        }
      }
    } finally {
      settling = false;
    }
  }
  /** Snapshot with only my own sent invites (one per writer per thread). */
  const snap = (target: InternalState): ClientState => {
    settleModeration(target);
    ensureDailySnapshot(target);
    ensureFeedRotation(target);
    const built = toSnapshot(
      target,
      target.me === null
        ? []
        : sentInvites
            .filter((entry) => entry.invitedBy === target.me?.penName)
            .map(({ threadId, penName }) => ({ threadId, penName })),
    );
    return {
      ...built,
      emailPreferences:
        target.me === null ? null : clone(emailPreferences),
    };
  };
  /** One page of a paged read; cursors are opaque decimal offsets in the sim. */
  const PAGE_SIZE = 20;
  function pageOf<T>(
    items: readonly T[],
    cursor: string | undefined,
  ): { page: T[]; nextCursor: string | null } {
    const offset =
      cursor === undefined ? 0 : Math.max(0, Number.parseInt(cursor, 10) || 0);
    const page = items.slice(offset, offset + PAGE_SIZE);
    const next = offset + PAGE_SIZE;
    return { page, nextCursor: next < items.length ? String(next) : null };
  }

  let persistenceHandler: ((notice: SimPersistenceNotice) => void) | null = null;
  let saveFailedNotified = false;

  const listeners = new Set<() => void>();
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let ambientTimer: ReturnType<typeof setTimeout> | null = null;
  let inviteTimer: ReturnType<typeof setTimeout> | null = null;
  const replyTimers = new Set<ReturnType<typeof setTimeout>>();
  /* Per-key write queues (code#10): draft saves/discards for one key and
     read-markers for one thread apply in call order, even when callers
     fire without awaiting — a slow discard can never land after, and
     delete, a save typed after it. */
  const writeQueues = new Map<string, Promise<void>>();

  function enqueueWrite(key: string, op: () => void): Promise<void> {
    const previous = writeQueues.get(key) ?? Promise.resolve();
    const chained = previous.then(op);
    const tail = chained.catch(() => undefined);
    writeQueues.set(key, tail);
    void tail.then(() => {
      if (writeQueues.get(key) === tail) {
        writeQueues.delete(key);
      }
    });
    return chained;
  }

  // Entity ids are random (privacy F15, see randomId); `seq` is kept
  // only so older persisted payloads round-trip untouched.
  function nowDate(): Date {
    const date = new Date();
    date.setDate(date.getDate() + dayOffsetDays);
    return date;
  }

  function todayString(): string {
    return formatLocalDate(nowDate());
  }

  function applyNow(target: InternalState): boolean {
    const current = nowDate();
    const previousDate = localDate(target.now);
    const currentDate = formatLocalDate(current);
    target.now = current.toISOString();
    target.seed = seedForDate(current);
    if (previousDate !== currentDate && target.me !== null) {
      target.me.wordsUsedToday = 0;
      target.me.spoolByUnit = { word: 0, char: 0 };
    }
    return previousDate !== currentDate;
  }

  function freshDraft(): InternalState {
    const draft = clone(state);
    // The mark store only grows by reference (perf#7); drafts share it rather
    // than deep-cloning every mark on every commit.
    draft.handMarks = state.handMarks;
    applyNow(draft);
    return draft;
  }

  function storageGet(key: string): string | null {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  function storageSet(key: string, value: string): boolean {
    try {
      globalThis.localStorage?.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  /** Copy the current main payload to the backup key (best effort). */
  function rotateBackup(): void {
    const current = storageGet(SIM_STORAGE_KEY);
    if (current !== null) {
      storageSet(SIM_BACKUP_KEY, current);
    }
  }

  function notifySaveFailed(): void {
    if (saveFailedNotified) return;
    saveFailedNotified = true;
    persistenceHandler?.("save-failed");
  }

  /*
   * Persist, never silently (perf#2): a quota refusal prunes the oldest
   * notifications, invites, then knotted threads and retries; only when
   * nothing is left to give does the host hear "save-failed" (once).
   */
  function persist(): void {
    if (typeof globalThis.localStorage === "undefined") return;
    const write = (): boolean => {
      let payload: string;
      try {
        const stored: StoredSim = {
          version: 8,
          state,
          seq,
          dayOffsetDays,
          autoActivity,
          identities,
          openingsIndex,
          invites: sentInvites,
          emailPreferencesByPenName,
        };
        payload = JSON.stringify(stored);
      } catch {
        return false;
      }
      return storageSet(SIM_STORAGE_KEY, payload);
    };
    if (write()) {
      saveFailedNotified = false;
      return;
    }
    const prunes: Array<() => boolean> = [
      () => {
        const next = pruneNotificationList(state.notifications, 20);
        if (next.length === state.notifications.length) return false;
        state.notifications = next;
        return true;
      },
      () => {
        if (sentInvites.length <= 20) return false;
        sentInvites = sentInvites.slice(-20);
        return true;
      },
      () => pruneThreadsFrom(state, 50),
      () => {
        if (state.notifications.length === 0) return false;
        state.notifications = [];
        return true;
      },
      () => pruneThreadsFrom(state, Number.POSITIVE_INFINITY),
    ];
    for (const prune of prunes) {
      if (!prune()) continue;
      snapshot = snap(state);
      if (write()) {
        saveFailedNotified = false;
        return;
      }
    }
    notifySaveFailed();
  }

  function parseStored(raw: string | null): StoredSim | null {
    if (raw === null) return null;
    try {
      const parsed = JSON.parse(raw) as {
        version?: unknown;
        state?: unknown;
        invites?: unknown;
        seq?: unknown;
        dayOffsetDays?: unknown;
        autoActivity?: unknown;
        identities?: unknown;
        openingsIndex?: unknown;
        emailPreferencesByPenName?: unknown;
      };
      if (
        parsed.version !== 4 &&
        parsed.version !== 5 &&
        parsed.version !== 6 &&
        parsed.version !== 7 &&
        parsed.version !== 8
      ) {
        return null;
      }
      const migrated = migrateState(parsed.state);
      if (migrated === null || !isValidState(migrated)) return null;
      const invites = Array.isArray(parsed.invites)
        ? parsed.invites.filter(
            (entry): entry is SentInvite =>
              isRecord(entry) &&
              typeof entry.threadId === "string" &&
              typeof entry.penName === "string" &&
              typeof entry.invitedBy === "string" &&
              typeof entry.at === "string",
          )
        : [];
      const identities = isRecord(parsed.identities)
        ? (parsed.identities as Record<string, Identity>)
        : {};
      // Round 3 (v6): identities saved before readLanguages read every
      // language until they choose. Contract freeze (plan 04): the
      // same backfill for claimed and the per-unit spool.
      for (const identity of Object.values(identities)) {
        if (isRecord(identity) && isRecord(identity.me) && !Array.isArray(identity.me.readLanguages)) {
          identity.me.readLanguages = [];
        }
        if (isRecord(identity) && isRecord(identity.me)) {
          if (typeof identity.me.claimed !== "boolean") identity.me.claimed = true;
          if (!isRecord(identity.me.spoolByUnit)) {
            identity.me.spoolByUnit = {
              word: typeof identity.me.wordsUsedToday === "number" ? identity.me.wordsUsedToday : 0,
              char: 0,
            };
          }
        }
      }
      const emailPreferencesByPenName: Record<string, EmailPreferences> = {};
      if (isRecord(parsed.emailPreferencesByPenName)) {
        for (const [penName, value] of Object.entries(parsed.emailPreferencesByPenName)) {
          emailPreferencesByPenName[penName] = normalizeSimEmailPreferences(value);
        }
      }
      return {
        version: 8,
        state: migrated,
        seq: typeof parsed.seq === "number" ? parsed.seq : 10_000,
        dayOffsetDays: typeof parsed.dayOffsetDays === "number" ? parsed.dayOffsetDays : 0,
        autoActivity: parsed.autoActivity !== false,
        identities,
        openingsIndex: typeof parsed.openingsIndex === "number" ? parsed.openingsIndex : 0,
        invites,
        emailPreferencesByPenName,
      };
    } catch {
      return null;
    }
  }

  /*
   * Load with a safety net (perf#3, code#3): a valid main payload rotates
   * into the backup key; an unreadable main is quarantined verbatim. The
   * fallback chain then runs v8 backup, v7 main and backup, v6, v5 and
   * v4 — the keys those versions actually live under — and only when
   * nothing anywhere parses is a fresh seed started, each recovery step
   * reported through the persistence handler, never silently reseeded.
   * A legacy winner rides back clean (no notice when no v8 key existed at
   * all: that is an ordinary upgrade); hydrate clears the legacy keys
   * once the migrated state is persisted as v8.
   */
  function loadPersisted(): {
    stored: StoredSim | null;
    notice: SimPersistenceNotice | null;
    legacy: boolean;
  } {
    const mainRaw = storageGet(SIM_STORAGE_KEY);
    const main = parseStored(mainRaw);
    if (main !== null) {
      rotateBackup();
      return { stored: main, notice: null, legacy: false };
    }
    if (mainRaw !== null) {
      storageSet(SIM_QUARANTINE_KEY, mainRaw);
    }
    const hadCurrent = mainRaw !== null || storageGet(SIM_BACKUP_KEY) !== null;
    const candidates: readonly { key: string; legacy: boolean }[] = [
      { key: SIM_BACKUP_KEY, legacy: false },
      { key: "st-sim-v7", legacy: true },
      { key: "st-sim-v7-backup", legacy: true },
      { key: "st-sim-v6", legacy: true },
      { key: "st-sim-v6-backup", legacy: true },
      { key: "st-sim-v5", legacy: true },
      { key: "st-sim-v5-backup", legacy: true },
      { key: "st-sim-v4", legacy: true },
      { key: "st-sim-v4-backup", legacy: true },
    ];
    let sawAnyRaw = hadCurrent;
    for (const { key, legacy } of candidates) {
      const raw = storageGet(key);
      if (raw === null) continue;
      sawAnyRaw = true;
      const parsed = parseStored(raw);
      if (parsed !== null) {
        return {
          stored: parsed,
          notice: !legacy || hadCurrent ? "recovered-backup" : null,
          legacy,
        };
      }
    }
    if (sawAnyRaw) {
      return { stored: null, notice: "reseeded", legacy: false };
    }
    return { stored: null, notice: null, legacy: false };
  }

  function commit(next: InternalState): void {
    state = next;
    snapshot = snap(state);
    searchEpoch += 1;
    persist();
    for (const listener of [...listeners]) listener();
  }

  function emit(): void {
    searchEpoch += 1;
    for (const listener of [...listeners]) listener();
  }

  /** The search projection for the current corpus epoch, cached across keystrokes. */
  function searchProjection(): Thread[] {
    if (searchCache !== null && searchCache.epoch === searchEpoch) {
      return searchCache.threads;
    }
    const threads = searchThreads(state);
    searchCache = { epoch: searchEpoch, threads };
    return threads;
  }

  function requireMe(target: InternalState): InternalMe {
    if (target.me === null) throw new StitchedError("signed-out", "signed out");
    return target.me;
  }

  function findThread(target: InternalState, threadId: string): InternalThread {
    const thread = target.threads.find((entry) => entry.id === threadId);
    if (!thread) throw new StitchedError("not-found", "thread not found");
    return thread;
  }

  function snapshotThread(target: InternalState, thread: InternalThread): Thread {
    return snap({ ...target, threads: [thread] }).threads[0] as Thread;
  }

  function threadHasMine(thread: InternalThread, penName: string | null): boolean {
    return penName !== null && thread.stitches.some((stitch) => stitch.ownerPenName === penName);
  }

  /**
   * Validate a stitch in its own counting mode (D-15): the mode's
   * per-stitch cap, the thread's remaining room in that mode, and my
   * spool in that mode. Word-mode text keeps the sim's long-standing
   * grapheme ceiling. Returns the counted text for the spool debit.
   */
  function validateStitchWords(
    text: string,
    me: Me,
    thread: Thread | null,
  ): ReturnType<typeof countForText> {
    if (hasForbiddenControls(text)) {
      throw new StitchedError("too-long", "that text cannot be used");
    }
    const counted = countForText(text);
    if (counted.units < 1) throw new StitchedError("empty", "a stitch is at least 1 word");
    if (counted.units > LIMITS[counted.unit].stitch) {
      throw new StitchedError(
        "too-long",
        counted.unit === "word"
          ? `a stitch is at most ${LIMITS.word.stitch} words`
          : `a stitch is at most ${LIMITS.char.stitch} characters`,
      );
    }
    if (counted.unit === "word" && counted.graphemes > STITCH_MAX_GRAPHEMES) {
      throw new StitchedError("too-long", `a stitch is at most ${STITCH_MAX_GRAPHEMES} characters`);
    }
    if (thread !== null) {
      const room = LIMITS[counted.unit].thread - threadUnits(thread, counted.unit);
      if (counted.units > room) {
        throw new StitchedError(
          "thread-full",
          counted.unit === "word"
            ? "not enough words left in this thread"
            : "not enough room left in this thread",
        );
      }
    }
    if (counted.units > spoolLeftToday(me, counted.unit)) {
      throw new StitchedError(
        "no-words",
        counted.unit === "word" ? "not enough words left today" : "not enough characters left today",
      );
    }
    return counted;
  }

  /** Register a mark version once in the store and return its id (perf#7). */
  function registerMark(target: InternalState, mark: HandMark): string {
    if (target.handMarks[mark.id] === undefined) {
      target.handMarks[mark.id] = clone(mark);
    }
    return mark.id;
  }

  /**
   * The hand mark version a new stitch pins, by reference: the writer's
   * current mark for named stitches, nothing at all for anonymous ones — ever.
   */
  function pinnedMarkRef(
    target: InternalState,
    signature: Signature | null,
    mark: HandMark | null | undefined,
  ): string | null {
    return signature === "named" && mark ? registerMark(target, mark) : null;
  }

  function recordPublish(
    me: InternalMe,
    counted: ReturnType<typeof countForText>,
    signature: Signature,
  ): void {
    const spent = me.spoolByUnit ?? { word: me.wordsUsedToday ?? 0, char: 0 };
    spent[counted.unit] += counted.units;
    me.spoolByUnit = spent;
    // The compatibility scalar always mirrors the word pool.
    me.wordsUsedToday = spent.word;
    const today = todayString();
    if (!me.keptDates.includes(today)) {
      me.keptDates = [...me.keptDates, today].sort();
    }
    me.lastSignature = signature;
  }

  /** The writer's recent served texts (cross-thread repeat screen input). */
  function writerRecentTexts(target: InternalState, penName: string): string[] {
    const texts: string[] = [];
    for (const thread of target.threads) {
      for (const stitch of thread.stitches) {
        if (stitch.ownerPenName === penName && isServedStitch(stitch)) texts.push(stitch.text);
      }
    }
    return texts.slice(-20);
  }

  /** Commit a publish draft with tier-2 settling suppressed (plan 20, WP-E). */
  function commitPublish(next: InternalState): void {
    settleSuppressed = true;
    try {
      commit(next);
    } finally {
      settleSuppressed = false;
    }
  }

  function recordModerationAttempt(
    target: InternalState,
    stitchId: string | null,
    outcome: SimWriteOutcome,
    form: string,
    source: "hold" | "fail-open" | null,
  ): void {
    target.moderation ??= emptySimModerationState();
    target.moderation.attempts = [
      ...target.moderation.attempts,
      {
        id: randomId("modattempt"),
        stitchId,
        disposition: outcome.disposition,
        verdict: outcome.tier1?.verdict ?? null,
        reason:
          outcome.tier1?.reason ?? (outcome.disposition === "unavailable" ? "borderline" : null),
        confidence: outcome.tier1?.confidence ?? null,
        screens: outcome.screens,
        form,
        source,
        createdAt: stampIso(target.now),
      },
    ].slice(-500);
  }

  function recordModerationVerdict(
    target: InternalState,
    stitchId: string,
    tier1: Tier1Result,
  ): void {
    target.moderation ??= emptySimModerationState();
    target.moderation.verdicts = [
      ...target.moderation.verdicts,
      {
        id: randomId("modverdict"),
        stitchId,
        tier: 1 as const,
        verdict: tier1.verdict,
        reason: tier1.reason,
        confidence: tier1.confidence,
        model: SIM_FAKE_MODEL,
        promptVersion: SIM_PROMPT_VERSION,
        mode: "enforce" as const,
        createdAt: stampIso(target.now),
      },
    ].slice(-500);
  }

  function queueModerationJob(
    target: InternalState,
    stitchId: string,
    source: "hold" | "fail-open",
  ): void {
    target.moderation ??= emptySimModerationState();
    if (target.moderation.jobs.some((job) => job.stitchId === stitchId && job.status === "pending")) {
      return;
    }
    target.moderation.jobs = [
      ...target.moderation.jobs,
      {
        id: randomId("modjob"),
        stitchId,
        source,
        status: "pending",
        verdictId: null,
        createdAt: stampIso(target.now),
      },
    ];
  }

  /** Remember a published mutation id (bounded ledger, oldest evicted). */
  function recordMutation(target: InternalState, clientMutationId: string, value: string): void {
    const next = { ...(target.mutationIds ?? {}), [clientMutationId]: value };
    const keys = Object.keys(next);
    if (keys.length > 500) {
      for (const key of keys.slice(0, keys.length - 500)) delete next[key];
    }
    target.mutationIds = next;
  }

  /** Remember that my own writing has seen this thread up to `stitchId`. */
  function markReadUpTo(me: InternalMe, threadId: string, stitchId: string): void {
    me.lastReadStitchIds = { ...(me.lastReadStitchIds ?? {}), [threadId]: stitchId };
  }

  function pushNotification(
    target: InternalState,
    kind: Notification["kind"],
    threadId: string,
    penName: string | null,
    stitchId?: string,
  ): void {
    target.notifications = pruneNotificationList(
      [
        ...target.notifications,
        {
          id: randomId("notif"),
          kind,
          threadId,
          penName,
          ...(stitchId === undefined ? {} : { stitchId }),
          createdAt: stampIso(target.now),
          read: false,
        },
      ],
      MAX_NOTIFICATIONS,
    );
  }

  /** No knotted notification for a knot I caused myself; actorPenName is the knotting hand. */
  function maybeNotifyKnotted(
    target: InternalState,
    thread: InternalThread,
    actorPenName: string | null,
  ): void {
    if (target.me === null) return;
    if (actorPenName !== null && actorPenName === target.me.penName) return;
    if (threadHasMine(thread, target.me.penName)) {
      pushNotification(target, "knotted", thread.id, null);
    }
  }

  /** Strands (ST0): whether every strand of the thread is knotted (rules §5). */
  function allStrandsKnotted(thread: InternalThread): boolean {
    const strands = deriveStrands(thread, thread.knottedStrandEndIds ?? []);
    return strands.length > 0 && strands.every((strand) => strand.knotted);
  }

  /**
   * Strands (ST0): the ends a stitch can still continue — strand ends
   * neither knotted nor at cap — most recently published first. The
   * ambient writers stitch the newest open end, which on an unsplit
   * thread is simply the last stitch, as before.
   */
  function openStrandEnds(
    thread: InternalThread,
  ): { end: InternalStitch; path: InternalStitch[] }[] {
    if (thread.knottedAt !== null) return [];
    const knottedEnds = new Set(thread.knottedStrandEndIds ?? []);
    const indexOf = new Map(thread.stitches.map((stitch, index) => [stitch.id, index]));
    return strandPaths(thread)
      .flatMap((path) => {
        const end = path[path.length - 1];
        if (end === undefined || knottedEnds.has(end.id) || pathAtCap(path)) return [];
        return [{ end: end as InternalStitch, path: path as InternalStitch[] }];
      })
      .sort(
        (a, b) =>
          (indexOf.get(b.end.id) ?? -1) - (indexOf.get(a.end.id) ?? -1),
      );
  }

  /** Strands (ST0, rules §7): whether `penName` wrote anywhere on this stitch's path. */
  function pathHasOwner(thread: InternalThread, stitchId: string, penName: string): boolean {
    return strandOf(thread, stitchId).some((stitch) => stitch.ownerPenName === penName);
  }

  // ---------- fake writers ----------

  function handOfWriter(thread: InternalThread, penName: string): HandId | null {
    for (const stitch of thread.stitches) {
      if (stitch.ownerPenName === penName) return stitch.hand;
    }
    return null;
  }

  function pickWriter(
    target: InternalState,
    thread: InternalThread,
    parent: InternalStitch,
  ): string | null {
    const myName = target.me?.penName ?? null;
    const candidates = WRITERS.map((writer) => writer.penName).filter((penName) => {
      if (penName === myName) return false;
      const hand = handOfWriter(thread, penName);
      if (hand !== null && hand === parent.hand) return false;
      if (parent.ownerPenName === penName) return false;
      if (hand !== null) {
        const count = thread.stitches.filter((stitch) => stitch.hand === hand).length;
        if (count >= MAX_STITCHES_PER_HAND) return false;
      }
      return true;
    });
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)] ?? null;
  }

  function pickIncomingText(
    thread: InternalThread,
    path: readonly { text: string }[],
  ): string | null {
    const pool = INCOMING.filter((entry) => entry.form === thread.form);
    if (pool.length === 0) return null;
    const used = new Set(thread.stitches.map((stitch) => stitch.text));
    // Strands (ST0): the word cap is per strand now (rules §4), so an
    // incoming line must fit the path it would extend, not the thread.
    const total = path.reduce((sum, stitch) => sum + countWords(stitch.text), 0);
    const fitsIn = (entries: typeof pool): typeof pool =>
      entries.filter(
        (entry) =>
          !used.has(entry.text) && total + countWords(entry.text) <= THREAD_MAX_WORDS,
      );
    // A thread in another language usually draws replies in its own
    // language (round 3); stitches may still land in any language, so
    // the wider pool stands behind it.
    const inLanguage = fitsIn(pool.filter((entry) => (entry.lang ?? "en") === thread.lang));
    const fits = inLanguage.length > 0 ? inLanguage : fitsIn(pool);
    if (fits.length === 0) return null;
    return fits[Math.floor(Math.random() * fits.length)]?.text ?? null;
  }

  function addFakeStitch(
    target: InternalState,
    thread: InternalThread,
    forcedPenName?: string,
  ): boolean {
    if (thread.knottedAt !== null) return false;
    // Strands (ST0): the stitch continues the newest open strand end;
    // a thread whose every strand is capped or knotted has none.
    const openEnd = openStrandEnds(thread)[0];
    if (openEnd === undefined) return false;
    const parent = openEnd.end;
    let penName: string | null;
    if (forcedPenName !== undefined) {
      // An invited writer stitches only under the same rules as any hand:
      // never twice in a row along the path, at most two in the thread.
      if (parent.ownerPenName === forcedPenName) return false;
      const forcedHand = handOfWriter(thread, forcedPenName);
      if (forcedHand !== null && forcedHand === parent.hand) return false;
      if (
        forcedHand !== null &&
        thread.stitches.filter((stitch) => stitch.hand === forcedHand).length >=
          MAX_STITCHES_PER_HAND
      ) {
        return false;
      }
      if (target.me !== null && target.me.penName === forcedPenName) return false;
      penName = forcedPenName;
    } else {
      penName = pickWriter(target, thread, parent);
    }
    if (penName === null) return false;
    const text = pickIncomingText(thread, openEnd.path);
    if (text === null) return false;
    let hand = handOfWriter(thread, penName);
    let signature: Signature | null = null;
    if (hand !== null) {
      signature =
        thread.stitches.find((stitch) => stitch.hand === hand)?.signature ?? null;
    }
    if (hand === null) {
      hand = randomId("hand");
    }
    if (signature === null) {
      signature = Math.random() < 0.6 ? "named" : "anonymous";
    }
    const stitch: InternalStitch = {
      id: randomId("stitch"),
      threadId: thread.id,
      hand,
      signature,
      penName: signature === "named" ? penName : null,
      isMine: false,
      handMarkRef: pinnedMarkRef(target, signature, fakeHandMarkFor(penName)),
      ownerPenName: penName,
      text,
      createdAt: stampIso(target.now),
      parentStitchId: parent.id,
    };
    thread.stitches.push(stitch);
    // Strands (ST0, rules §7): a stitch notifies writers on its own
    // path only — in the sim, that is me, when I wrote on this path.
    if (target.me !== null && pathHasOwner(thread, stitch.id, target.me.penName)) {
      pushNotification(target, "stitched", thread.id, stitch.penName, stitch.id);
    }
    markCapKnottedEnds(thread);
    if (allStrandsKnotted(thread)) {
      thread.knottedAt = stampIso(target.now);
      maybeNotifyKnotted(target, thread, penName);
    }
    return true;
  }

  function addNewThread(target: InternalState): boolean {
    if (OPENINGS.length === 0) return false;
    // The ambient world is capped (perf#15): prune oldest knotted threads first.
    if (target.threads.length >= MAX_THREADS) {
      pruneThreadsFrom(target, target.threads.length - MAX_THREADS + 1);
    }
    const opening = OPENINGS[openingsIndex % OPENINGS.length];
    openingsIndex += 1;
    if (!opening) return false;
    const pool = WRITERS.map((writer) => writer.penName).filter(
      (penName) => target.me === null || penName !== target.me.penName,
    );
    if (pool.length === 0) return false;
    const penName = pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
    const threadId = randomId("thread");
    const hand = randomId("hand");
    const signature: Signature = Math.random() < 0.6 ? "named" : "anonymous";
    const threadLang = opening.lang ?? detectLanguage(opening.text);
    // Ambient stitchers also continue the day's line (daily line round,
    // WP0): some arrivals open on today's head for their shard, so the
    // wall grows through the simulated day like the real one would.
    let ambientLineId: string | null = null;
    if (Math.random() < 0.4) {
      const line = dailyLineForDate(localDate(target.now), threadLang);
      if (line !== null) ambientLineId = line.id;
    }
    target.threads.push({
      id: threadId,
      form: opening.form,
      title: opening.title,
      seed: null,
      tags: [...(opening.tags ?? [])],
      lang: threadLang,
      dailyLineId: ambientLineId,
      createdAt: stampIso(target.now),
      knottedAt: null,
      keptByMe: false,
      knottedStrandEndIds: [],
      stitches: [
        {
          id: randomId("stitch"),
          threadId,
          hand,
          signature,
          penName: signature === "named" ? penName : null,
          isMine: false,
          handMarkRef: pinnedMarkRef(target, signature, fakeHandMarkFor(penName)),
          ownerPenName: penName,
          text: opening.text,
          createdAt: stampIso(target.now),
          parentStitchId: null,
        },
      ],
    });
    return true;
  }

  // ---------- timers ----------

  function clearAmbient(): void {
    if (ambientTimer !== null) {
      clearTimeout(ambientTimer);
      ambientTimer = null;
    }
  }

  function clearReplies(): void {
    for (const timer of replyTimers) clearTimeout(timer);
    replyTimers.clear();
  }

  function clearTick(): void {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function scheduleReply(threadId: string): void {
    if (!autoActivity) return;
    const delay = 20_000 + Math.random() * 40_000;
    const timer = setTimeout(() => {
      replyTimers.delete(timer);
      if (!autoActivity) return;
      const draft = clone(state);
      applyNow(draft);
      const thread = draft.threads.find((entry) => entry.id === threadId);
      if (!thread) return;
      if (addFakeStitch(draft, thread)) commit(draft);
    }, delay);
    replyTimers.add(timer);
  }

  function scheduleAmbient(): void {
    clearAmbient();
    if (!hydrated || !autoActivity) return;
    const delay = 60_000 + Math.random() * 60_000;
    ambientTimer = setTimeout(() => {
      ambientTimer = null;
      if (!autoActivity || !hydrated) return;
      const visible =
        typeof document === "undefined" || !document.hidden;
      if (visible) {
        const draft = clone(state);
        applyNow(draft);
        let did = false;
        if (Math.random() < 0.5) {
          did = addNewThread(draft);
        } else {
          const open = draft.threads.filter(
            (thread) =>
              thread.knottedAt === null &&
              !isFull(thread) &&
              thread.stitches.length > 0,
          );
          for (let attempt = 0; attempt < open.length && !did; attempt += 1) {
            const thread = open[Math.floor(Math.random() * open.length)];
            if (thread && addFakeStitch(draft, thread)) did = true;
          }
        }
        if (did) commit(draft);
      }
      scheduleAmbient();
    }, delay);
  }

  function clearInviteTimer(): void {
    if (inviteTimer !== null) {
      clearTimeout(inviteTimer);
      inviteTimer = null;
    }
  }

  /** An invited fake writer accepts about half the time and stitches 15-45s later. */
  function scheduleInviteReply(threadId: string, penName: string): void {
    if (!autoActivity) return;
    if (!WRITERS.some((writer) => writer.penName === penName)) return;
    if (Math.random() >= 0.5) return;
    const delay = 15_000 + Math.random() * 30_000;
    const timer = setTimeout(() => {
      replyTimers.delete(timer);
      if (!autoActivity) return;
      const draft = clone(state);
      applyNow(draft);
      const thread = draft.threads.find((entry) => entry.id === threadId);
      if (!thread) return;
      if (addFakeStitch(draft, thread, penName)) commit(draft);
    }, delay);
    replyTimers.add(timer);
  }

  /** A fake writer already in an open thread invites me to it. */
  function addInviteToMe(target: InternalState): boolean {
    if (target.me === null) return false;
    const myName = target.me.penName;
    const writerNames = new Set(WRITERS.map((writer) => writer.penName));
    const eligible = target.threads.filter(
      (thread) =>
        thread.knottedAt === null &&
        !isFull(thread) &&
        !threadHasMine(thread, myName) &&
        thread.stitches.some(
          (stitch) =>
            typeof stitch.ownerPenName === "string" &&
            stitch.ownerPenName !== myName &&
            writerNames.has(stitch.ownerPenName),
        ),
    );
    if (eligible.length === 0) return false;
    const thread = eligible[Math.floor(Math.random() * eligible.length)];
    if (!thread) return false;
    const participants = [
      ...new Set(
        thread.stitches
          .map((stitch) => stitch.ownerPenName)
          .filter(
            (name): name is string =>
              typeof name === "string" && name !== myName && writerNames.has(name),
          ),
      ),
    ];
    const namedParticipants = participants.filter((name) =>
      thread.stitches.some(
        (stitch) => stitch.ownerPenName === name && stitch.signature === "named",
      ),
    );
    // Privacy F12: an inviter whose stitches in this thread are all
    // anonymous is never named to the invitee — the actor stays null
    // and the bell reads "someone invited you". A named participant,
    // when one exists, is the inviter.
    const inviter =
      namedParticipants.length > 0
        ? (namedParticipants[Math.floor(Math.random() * namedParticipants.length)] ?? null)
        : null;
    pushNotification(target, "invited", thread.id, inviter);
    return true;
  }

  function scheduleInviteTimer(): void {
    clearInviteTimer();
    if (!hydrated || !autoActivity) return;
    const delay = 120_000 + Math.random() * 120_000;
    inviteTimer = setTimeout(() => {
      inviteTimer = null;
      if (!autoActivity || !hydrated) return;
      const visible = typeof document === "undefined" || !document.hidden;
      if (visible && state.me !== null) {
        const draft = clone(state);
        applyNow(draft);
        if (addInviteToMe(draft)) commit(draft);
      }
      scheduleInviteTimer();
    }, delay);
  }

  function startTick(): void {
    clearTick();
    tickTimer = setInterval(() => {
      // Only commit when the minute changes (which includes day rollover);
      // an idle tick must not clone, persist, or rerender.
      if (minuteKey(nowDate()) === minuteKey(new Date(state.now))) return;
      const draft = clone(state);
      applyNow(draft);
      commit(draft);
    }, 30_000);
  }

  function fakeHistory(today: string): string[] {
    const gaps = new Set([3, 8, 14, 19]);
    const dates: string[] = [];
    for (let daysAgo = 21; daysAgo >= 1; daysAgo -= 1) {
      if (!gaps.has(daysAgo)) dates.push(shiftLocalDate(today, -daysAgo));
    }
    return dates;
  }

  const client: SimClient = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
    getServerSnapshot() {
      return getServerState();
    },

    async signIn({ penName, letters }) {
      const name = normalizePenName(penName);
      if (validatePenName(name) !== null) {
        throw new StitchedError(
          "invalid-pen-name",
          "pen name must be 3 to 20 characters with at least one letter or digit",
        );
      }
      if (state.me !== null) throw new StitchedError("not-allowed", "already signed in");
      const draft = freshDraft();
      // A returning writer signs back in by skeleton: case, accents and
      // lookalike swaps still find (and restore) their saved identity. A
      // skeleton that matches a seed writer, or any hand already in the
      // threads, but no saved identity is taken — nobody wears marrow's
      // name but marrow.
      const skeleton = penNameSkeleton(name);
      const saved =
        identities[name] ??
        Object.values(identities).find(
          (entry) => penNameSkeleton(entry.me.penName) === skeleton,
        );
      if (saved === undefined) {
        const taken = new Set<string>(WRITERS.map((writer) => writer.penName));
        for (const thread of draft.threads) {
          for (const stitch of thread.stitches) {
            if (stitch.penName !== null) taken.add(stitch.penName);
            if (stitch.ownerPenName) taken.add(stitch.ownerPenName);
          }
        }
        if (validatePenName(name, taken) === "taken") {
          throw new StitchedError("invalid-pen-name", "that pen name is taken");
        }
      }
      let me: InternalMe;
      let notifications: Notification[];
      if (saved !== undefined) {
        const { handMark: savedMark, ...restMe } = clone(saved.me);
        me = {
          ...restMe,
          claimed: restMe.claimed ?? true,
          spoolByUnit: restMe.spoolByUnit ?? { word: restMe.wordsUsedToday ?? 0, char: 0 },
          readLanguages: normalizeReadLanguages(restMe.readLanguages ?? draft.readLanguages),
          handMarkRef: savedMark ? registerMark(draft, savedMark) : null,
        };
        notifications = pruneNotificationList(clone(saved.notifications), MAX_NOTIFICATIONS);
        if (saved.day !== todayString()) {
          me.wordsUsedToday = 0;
          me.spoolByUnit = { word: 0, char: 0 };
        }
      } else {
        me = {
          id: randomId("me"),
          penName: name,
          claimed: true,
          keptDates: [],
          spoolByUnit: { word: 0, char: 0 },
          wordsUsedToday: 0,
          lastSignature: null,
          handMarkRef: null,
          following: [],
          keeps: [],
          readLanguages: [...draft.readLanguages],
          blockedHands: [],
          lastReadStitchIds: {},
        };
        notifications = [];
      }
      draft.me = me;
      // WP-S: restore this writer's lifecycle preferences, if any.
      emailPreferences = normalizeSimEmailPreferences(
        emailPreferencesByPenName[me.penName] ??
          saved?.emailPreferences ??
          DEFAULT_EMAIL_PREFERENCES,
      );
      // Claim-screen letters (G1 amended 2026-12-12): a first
      // sign-in carrying the boxes records the chosen cadence as
      // its starting preferences, exactly as the HTTP claim
      // records source "signup". A returning writer keeps the
      // preferences they already hold; neither box ticked leaves
      // the all-off default.
      if (saved === undefined && letters !== undefined) {
        emailPreferences = normalizeSimEmailPreferences({
          ...DEFAULT_EMAIL_PREFERENCES,
          lineCadence: signupCadence({
            weekly: letters.weekly === true,
            daily: letters.daily === true,
          }),
        });
        emailPreferencesByPenName[me.penName] = clone(emailPreferences);
      }
      // The effective list follows the signed-in reader (decision 3).
      draft.readLanguages = [...me.readLanguages];
      draft.notifications = notifications;
      commit(draft);
    },

    async signOut() {
      if (state.me === null) return;
      const draft = freshDraft();
      const me = requireMe(draft);
      const snapMe = snapshotMe(draft);
      if (snapMe !== null) {
        identities[me.penName] = {
          me: snapMe,
          notifications: clone(draft.notifications),
          day: todayString(),
          emailPreferences: clone(emailPreferences),
        };
        emailPreferencesByPenName[me.penName] = clone(emailPreferences);
      }
      emailPreferences = { ...DEFAULT_EMAIL_PREFERENCES };
      draft.me = null;
      draft.notifications = [];
      commit(draft);
    },

    async signOutEverywhere() {
      // Sim divergence: there is only the one local session to end.
      await client.signOut();
    },

    async requestMagicLink() {
      // Sim divergence: no mail is sent and no session changes; the
      // fake login (`signIn`) remains the way in under the simulator.
    },

    async claimPenName(input) {
      if (input.acceptTerms !== true || input.ageAttestation !== true) {
        throw new StitchedError("not-allowed", "terms and age attestation are required");
      }
      const name = normalizePenName(input.penName);
      if (state.me !== null) {
        // A sim sign-in already claimed its name (divergence): claiming
        // again only works for that same name. The timezone is never
        // stored on a snapshot identity and the Turnstile token is
        // pass-through, as in every sim method.
        if (penNameSkeleton(name) !== penNameSkeleton(state.me.penName)) {
          throw new StitchedError("not-allowed", "already claimed");
        }
        const draft = freshDraft();
        const me = requireMe(draft);
        me.readLanguages = normalizeReadLanguages(input.readLanguages ?? []);
        draft.readLanguages = [...me.readLanguages];
        // Claim-screen letters on a same-name re-claim (the sim's
        // already-claimed divergence): the boxes become the
        // starting cadence, as a first claim would record.
        if (input.letters !== undefined) {
          emailPreferences = normalizeSimEmailPreferences({
            ...DEFAULT_EMAIL_PREFERENCES,
            lineCadence: signupCadence({
              weekly: input.letters.weekly === true,
              daily: input.letters.daily === true,
            }),
          });
          emailPreferencesByPenName[me.penName] = clone(emailPreferences);
        }
        commit(draft);
        return;
      }
      await client.signIn({ penName: name, letters: input.letters });
      const draft = freshDraft();
      if (draft.me !== null && input.readLanguages !== undefined) {
        draft.me.readLanguages = normalizeReadLanguages(input.readLanguages);
        draft.readLanguages = [...draft.me.readLanguages];
        commit(draft);
      }
    },

    async checkPenNameAvailability(penName) {
      const name = normalizePenName(penName);
      const taken = new Set<string>(WRITERS.map((writer) => writer.penName));
      for (const identity of Object.values(identities)) {
        taken.add(identity.me.penName);
      }
      if (state.me !== null) taken.add(state.me.penName);
      for (const thread of state.threads) {
        for (const stitch of thread.stitches) {
          if (stitch.penName !== null) taken.add(stitch.penName);
          if (stitch.ownerPenName) taken.add(stitch.ownerPenName);
        }
      }
      return { available: validatePenName(name, taken) === null };
    },

    async openThread(input) {
      const { form, title, text, signature, useSeed, tags, lang, dailyLineId, clientMutationId } = input;
      // Retry safety (plan 04, E6): an already-published mutation
      // returns its thread before any other check, with no double
      // spool debit.
      const priorThread = state.mutationIds?.[clientMutationId];
      if (priorThread?.startsWith("thread:")) {
        const priorId = priorThread.slice("thread:".length);
        // Fake moderation (plan 20, WP-E): a retry of a quarantined
        // opening waits again; a settled hide does not come back.
        const priorStitch = state.threads.find((entry) => entry.id === priorId)?.stitches[0];
        if (priorStitch?.quarantinedAt) {
          throw new StitchedError("second-read", "this one is waiting for a second read");
        }
        if (priorStitch?.hiddenAt) {
          throw new StitchedError("not-a-stitch", "this one doesn't read as a stitch yet");
        }
        const existing = snapshot.threads.find((entry) => entry.id === priorId);
        if (existing) return existing;
      }
      const draft = freshDraft();
      const me = requireMe(draft);
      if (!FORMS.includes(form)) throw new StitchedError("unknown", "unknown form");
      // Tags belong to the whole thread, set once by the opener (decision 2).
      const normalizedTags: string[] = [];
      for (const rawTag of tags ?? []) {
        const tag = normalizeTag(rawTag);
        if (tag === null) {
          throw new StitchedError("invalid-tags", "tags are lowercase words, up to 24 characters");
        }
        normalizedTags.push(tag);
      }
      // One definition (code#13/#14): normalise forgivingly above, then
      // the domain's strict check arbitrates count and duplicates.
      const tagCheck = validateTags(normalizedTags);
      if (!tagCheck.ok) {
        throw new StitchedError(
          "invalid-tags",
          tagCheck.reason === "too-many"
            ? `at most ${TAG_MAX} tags`
            : tagCheck.reason === "duplicate"
              ? "tags must be different"
              : "tags are lowercase words, up to 24 characters",
        );
      }
      const langPrimary = lang !== undefined ? primaryLanguageSubtag(lang) : "";
      const threadLang = langPrimary !== "" ? langPrimary : detectLanguage(text);
      // The line id is checked against today's line for the opener's
      // shard (daily line round, WP0): a stale or wrong-shard id opens
      // an ordinary headless thread and never blocks publishing.
      const todayLine = dailyLineForDate(
        localDate(draft.now),
        dailyLineShard(draft.readLanguages ?? [], browserReadLanguages()),
      );
      const offeredLine = resolveDailyLine(dailyLineId);
      const acceptedLineId =
        offeredLine !== null && todayLine !== null && offeredLine.id === todayLine.id
          ? offeredLine.id
          : null;
      const trimmedTitle = title === null ? null : title.trim();
      let finalTitle: string | null = null;
      if (trimmedTitle !== null && trimmedTitle !== "") {
        if (
          countWords(trimmedTitle) < 1 ||
          hasForbiddenControls(trimmedTitle) ||
          !validateTitle(trimmedTitle)
        ) {
          throw new StitchedError("title-too-long", "that title is too long");
        }
        finalTitle = trimmedTitle;
      }
      const counted = validateStitchWords(text, me, null);
      // Fake tier 1 at write (plan 20, WP-E), before any state mutates:
      // reject keeps the draft and spends no spool; quarantine records
      // the unpublished stitch below and throws after its commit.
      const tier1Input = {
        candidateText: text,
        previousText: null,
        sameHandAsPrevious: false,
        form,
        opening: { title: finalTitle, tags: normalizedTags },
      };
      const outcome = await moderateSimAtWrite(
        fakeModerator,
        tier1Input,
        simScreenFlags(tier1Input, { writerRecentTexts: writerRecentTexts(draft, me.penName) }),
      );
      if (outcome.disposition === "reject") {
        recordModerationAttempt(draft, null, outcome, form, null);
        commitPublish(draft);
        throw new StitchedError("not-a-stitch", "this one doesn't read as a stitch yet");
      }
      const quarantined = outcome.disposition === "quarantine";
      const threadId = randomId("thread");
      const hand = randomId("hand");
      const stitch: InternalStitch = {
        id: randomId("stitch"),
        threadId,
        hand,
        signature,
        penName: signature === "named" ? me.penName : null,
        isMine: true,
        handMarkRef: pinnedMarkRef(draft, signature, resolveMark(draft, me.handMarkRef)),
        ownerPenName: me.penName,
        text,
        createdAt: stampIso(draft.now),
        parentStitchId: null,
        ...(quarantined
          ? { hiddenAt: stampIso(draft.now), quarantinedAt: stampIso(draft.now) }
          : {}),
      };
      const thread: InternalThread = {
        id: threadId,
        form,
        title: finalTitle,
        seed: useSeed ? draft.seed : null,
        tags: normalizedTags,
        lang: threadLang,
        dailyLineId: acceptedLineId,
        createdAt: stampIso(draft.now),
        knottedAt: null,
        keptByMe: false,
        knottedStrandEndIds: [],
        stitches: [stitch],
        // Quarantined opening: the thread hides with its stitch, so
        // no empty thread is ever served (mirrors the server insert).
        ...(quarantined ? { hiddenAt: stampIso(draft.now) } : {}),
      };
      draft.threads.push(thread);
      draft.keepsBy[threadId] = [];
      recordPublish(me, counted, signature);
      recordMutation(draft, clientMutationId, `thread:${threadId}`);
      if (outcome.tier1) recordModerationVerdict(draft, stitch.id, outcome.tier1);
      recordModerationAttempt(
        draft,
        stitch.id,
        outcome,
        form,
        quarantined || outcome.disposition === "hold"
          ? "hold"
          : outcome.disposition === "unavailable"
            ? "fail-open"
            : null,
      );
      if (quarantined || outcome.disposition === "hold") queueModerationJob(draft, stitch.id, "hold");
      if (outcome.disposition === "unavailable") queueModerationJob(draft, stitch.id, "fail-open");
      if (!quarantined) markReadUpTo(me, threadId, stitch.id);
      commitPublish(draft);
      if (quarantined) {
        throw new StitchedError("second-read", "this one is waiting for a second read");
      }
      scheduleReply(threadId);
      const returned = snapshot.threads.find((entry) => entry.id === threadId);
      if (!returned) throw new StitchedError("unknown", "thread not found");
      return returned;
    },

    async addStitch(input) {
      const { threadId, text, signature, clientMutationId, afterStitchId, startStrand } = input;
      // Retry safety (plan 04, E6): an already-published mutation
      // returns its stitch before any other check, no double debit.
      // A `thread-moved` verdict records no mutation, so the composer's
      // resolved retry with the same key publishes normally (ST0).
      const priorStitch = state.mutationIds?.[clientMutationId];
      if (priorStitch?.startsWith("stitch:")) {
        const stitchId = priorStitch.slice("stitch:".length);
        // Fake moderation (plan 20, WP-E): retries of quarantined or
        // settled-hidden stitches never publish a second copy.
        for (const thread of state.threads) {
          const existing = thread.stitches.find((entry) => entry.id === stitchId);
          if (existing?.quarantinedAt) {
            throw new StitchedError("second-read", "this one is waiting for a second read");
          }
          if (existing?.hiddenAt) {
            throw new StitchedError("not-a-stitch", "this one doesn't read as a stitch yet");
          }
        }
        for (const thread of snapshot.threads) {
          const existing = thread.stitches.find((entry) => entry.id === stitchId);
          if (existing) return existing;
        }
      }
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      const mine = thread.stitches.find((stitch) => stitch.ownerPenName === me.penName);
      if (mine && mine.signature !== signature) {
        throw new StitchedError("not-allowed", "signature is locked for this thread");
      }
      // Strands (ST0): resolve the stitch being continued. An explicit
      // `afterStitchId` must belong to this thread; omitted/null means
      // the default strand's end, the tail a strand-unaware caller
      // writes to.
      const explicitAfter = afterStitchId !== undefined && afterStitchId !== null;
      let target: InternalStitch | undefined;
      if (explicitAfter) {
        target = thread.stitches.find((stitch) => stitch.id === afterStitchId);
        if (target === undefined) {
          throw new StitchedError("not-found", "that stitch is not in this thread");
        }
      } else {
        const endId = defaultStrand(thread)[defaultStrand(thread).length - 1]?.id;
        target =
          endId === undefined
            ? undefined
            : thread.stitches.find((stitch) => stitch.id === endId);
        if (target === undefined) {
          throw new StitchedError("not-found", "thread not found");
        }
      }
      const snapThread = snapshotThread(draft, thread);
      // Fake tier 1 at write (plan 20, WP-E + strands integrator),
      // before the strand gates and any mutation — the server judges
      // before the thread lock too (collision/limits verdict after):
      // reject keeps the draft and spends no spool; quarantine records
      // the unpublished stitch below. The tier-1 context is the parent
      // stitch being continued (or split from), served-side — the
      // same previous-stitch rule the server publish flow applies.
      const visibleThreadStitches = thread.stitches.filter(isServedStitch);
      const parentVisible =
        (afterStitchId
          ? visibleThreadStitches.find((entry) => entry.id === afterStitchId)
          : visibleThreadStitches[visibleThreadStitches.length - 1]) ?? null;
      const tier1Input = {
        candidateText: text,
        previousText: parentVisible?.text ?? null,
        sameHandAsPrevious:
          parentVisible !== null && parentVisible.ownerPenName === me.penName,
        form: thread.form,
      };
      const outcome = await moderateSimAtWrite(
        fakeModerator,
        tier1Input,
        simScreenFlags(tier1Input, {
          threadTexts: visibleThreadStitches.map((entry) => entry.text),
          writerRecentTexts: writerRecentTexts(draft, me.penName),
        }),
      );
      if (outcome.disposition === "reject") {
        recordModerationAttempt(draft, null, outcome, thread.form, null);
        commitPublish(draft);
        throw new StitchedError("not-a-stitch", "this one doesn't read as a stitch yet");
      }
      const quarantined = outcome.disposition === "quarantine";
      const targetChildren = childrenMap(thread).get(target.id) ?? [];
      // Collision is never silent (rules §2): the writer continued a
      // stitch that has since gained a continuation. It verdicts
      // before the targeted gates below, so the choice always reaches
      // the writer (an "add mine after theirs" retry then meets the
      // ordinary gates on its new target); the draft is the caller's,
      // nothing publishes, nothing debits.
      if (explicitAfter && !startStrand && targetChildren.length > 0) {
        throw new StitchedError("thread-moved", "someone stitched while you wrote", {
          newStitches: descendantStitches(snapThread, target.id),
        });
      }
      const check = canAddStitch(snapThread, me, "word", target.id);
      if (!check.ok) {
        throw new StitchedError(check.reason, BLOCK_MESSAGES[check.reason] ?? check.reason);
      }
      // Split limits (rules §3), in publish order: a stitch takes at
      // most 2 continuations; a sibling publish takes the thread to
      // at most 3 strands.
      if (targetChildren.length >= MAX_CONTINUATIONS_PER_STITCH) {
        throw new StitchedError(
          "continuation-limit",
          BLOCK_MESSAGES["continuation-limit"] ?? "continuation-limit",
        );
      }
      if (targetChildren.length > 0 && strandPaths(thread).length >= MAX_STRANDS_PER_THREAD) {
        throw new StitchedError("strand-limit", BLOCK_MESSAGES["strand-limit"] ?? "strand-limit");
      }
      // Word room reads the target's path (rules §4): validate against
      // a thread carrying only that path's stitches.
      const counted = validateStitchWords(text, me, {
        ...snapThread,
        stitches: strandOf(snapThread, target.id),
      });
      let hand = mine?.hand ?? null;
      if (hand === null) {
        hand = randomId("hand");
      }
      const stitch: InternalStitch = {
        id: randomId("stitch"),
        threadId: thread.id,
        hand,
        signature,
        penName: signature === "named" ? me.penName : null,
        isMine: true,
        handMarkRef: pinnedMarkRef(draft, signature, resolveMark(draft, me.handMarkRef)),
        ownerPenName: me.penName,
        text,
        createdAt: stampIso(draft.now),
        parentStitchId: target.id,
        ...(quarantined
          ? { hiddenAt: stampIso(draft.now), quarantinedAt: stampIso(draft.now) }
          : {}),
      };
      thread.stitches.push(stitch);
      recordPublish(me, counted, signature);
      recordMutation(draft, clientMutationId, `stitch:${stitch.id}`);
      if (outcome.tier1) recordModerationVerdict(draft, stitch.id, outcome.tier1);
      recordModerationAttempt(
        draft,
        stitch.id,
        outcome,
        thread.form,
        quarantined || outcome.disposition === "hold"
          ? "hold"
          : outcome.disposition === "unavailable"
            ? "fail-open"
            : null,
      );
      if (quarantined || outcome.disposition === "hold") queueModerationJob(draft, stitch.id, "hold");
      if (outcome.disposition === "unavailable") queueModerationJob(draft, stitch.id, "fail-open");
      if (!quarantined) markReadUpTo(me, thread.id, stitch.id);
      // Per-strand knots (rules §5): a strand reaching its cap knots
      // alone; the thread knots when every strand has.
      markCapKnottedEnds(thread);
      if (allStrandsKnotted(thread)) {
        thread.knottedAt = stampIso(draft.now);
        maybeNotifyKnotted(draft, thread, me.penName);
      }
      commitPublish(draft);
      if (quarantined) {
        throw new StitchedError("second-read", "this one is waiting for a second read");
      }
      if (thread.knottedAt === null) scheduleReply(thread.id);
      const returned = snapshot.threads
        .find((entry) => entry.id === thread.id)
        ?.stitches.find((entry) => entry.id === stitch.id);
      if (!returned) throw new StitchedError("unknown", "stitch not found");
      return returned;
    },

    async knot(threadId, endStitchId) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      const snapThread = snapshotThread(draft, thread);
      if (!canKnot(snapThread, me, endStitchId)) {
        throw new StitchedError("not-allowed", "cannot knot this strand");
      }
      // Strands (ST0): knot the named strand, else the default strand;
      // the thread knots only when its last open strand knots (§5).
      const endId =
        endStitchId ?? defaultStrand(snapThread)[defaultStrand(snapThread).length - 1]?.id;
      if (endId === undefined) {
        throw new StitchedError("not-allowed", "cannot knot this strand");
      }
      thread.knottedStrandEndIds = [...new Set([...(thread.knottedStrandEndIds ?? []), endId])];
      if (allStrandsKnotted(thread)) {
        thread.knottedAt = stampIso(draft.now);
        maybeNotifyKnotted(draft, thread, me.penName);
      }
      commit(draft);
    },

    async invite({ threadId, penName }) {
      // Uniform response (D-25): unknown, ineligible, capped or
      // duplicate invites all resolve exactly like a sent one and drop
      // silently — never an oracle for who exists. A missing thread
      // still answers not-found.
      const draft = freshDraft();
      const thread = findThread(draft, threadId);
      if (!canInvite(snapshotThread(draft, thread), draft.me)) return;
      const me = requireMe(draft);
      const name = penName.trim();
      if (name === "" || name === me.penName) return;
      const known =
        WRITERS.some((writer) => writer.penName === name) ||
        me.following.includes(name) ||
        draft.threads.some((entry) =>
          entry.stitches.some(
            (stitch) => stitch.signature === "named" && stitch.penName === name,
          ),
        );
      if (!known) return;
      if (
        sentInvites.some(
          (entry) =>
            entry.threadId === thread.id && entry.penName === name && entry.invitedBy === me.penName,
        )
      ) {
        return;
      }
      sentInvites = [
        ...sentInvites,
        { threadId: thread.id, penName: name, invitedBy: me.penName, at: stampIso(draft.now) },
      ].slice(-MAX_SENT_INVITES);
      commit(draft);
      scheduleInviteReply(thread.id, name);
    },

    async toggleKeep(threadId) {
      const draft = freshDraft();
      const me = requireMe(draft);
      findThread(draft, threadId);
      const keeping = !me.keeps.includes(threadId);
      me.keeps = keeping
        ? [...me.keeps, threadId]
        : me.keeps.filter((entry) => entry !== threadId);
      const keepers = draft.keepsBy[threadId] ?? [];
      draft.keepsBy[threadId] = keeping
        ? keepers.includes(me.penName)
          ? keepers
          : [...keepers, me.penName]
        : keepers.filter((name) => name !== me.penName);
      commit(draft);
    },

    warmSearchIndex() {
      // Idle pre-build (perf item 5): fold/tokenize the projection
      // now so the first keystroke never pays the build. Search and
      // suggestTags rebuild lazily on the same epoch if a commit
      // lands first; the daily-snapshot ranks still refresh per query.
      ensureDailySnapshot(state);
      getSearchIndex(searchProjection());
    },

    async search(query) {
      // Over the snapshot projection only: anonymous stitches carry no
      // owner there, so no query can correlate them with a writer
      // (decision 5). No full snap (code#8): the day-rollover check
      // still runs, threads are projected without cloning the corpus,
      // and the opaque rank travels as its own internal map — frozen
      // at the boundary (privacy F4), bucketed in runSearch, and never
      // present in the results (F3). Reader context (languages and
      // blocks, F8) comes from the session state, not the query.
      ensureDailySnapshot(state);
      const ranks = new Map(Object.entries(state.frozenRanks ?? {}));
      return runSearch(
        searchProjection(),
        query,
        {
          readLanguages: state.readLanguages ?? [],
          blockedHands: state.me?.blockedHands ?? [],
        },
        ranks,
      );
    },

    async getEmailPreferences() {
      // Signed out reads the all-off defaults (plan 21 seam rule).
      if (state.me === null) return { ...DEFAULT_EMAIL_PREFERENCES };
      return clone(emailPreferences);
    },

    async setEmailPreferences(prefs) {
      if (state.me === null) {
        throw new StitchedError("not-allowed", "signed out");
      }
      emailPreferences = normalizeSimEmailPreferences(prefs);
      emailPreferencesByPenName[state.me.penName] = clone(emailPreferences);
      snapshot = snap(state);
      persist();
      emit();
    },

    async getPublicStats(penName) {
      // Per-profile fetch only (privacy F7): one writer's frozen
      // numbers, never the bulk map.
      ensureDailySnapshot(state);
      const stats = state.publicStatsSnapshot?.[penName];
      return stats === undefined ? null : clone(stats);
    },

    async getDailyWall(lineId) {
      // The reveal wall (daily line round, WP0): words-only cards over
      // the internal threads — the projection is built here, inside
      // the sim boundary, so no owner, hand, time, or count can cross
      // it. My own continuations and threads opened by a blocked hand
      // never appear. The sample is shuffled by a stable hash of the
      // local day, the viewer, the line, and the thread (ruling T3):
      // reopening the sheet shows the same cards in the same order.
      const resolved = resolveDailyLine(lineId);
      if (resolved === null) return [];
      const myName = state.me?.penName ?? null;
      const blocked = new Set(
        (state.me?.blockedHands ?? []).map((entry) => `${entry.threadId}:${entry.hand}`),
      );
      const viewer = myName ?? "signed-out";
      const date = localDate(state.now);
      const cards: DailyWallCard[] = [];
      for (const thread of state.threads) {
        if (thread.dailyLineId !== resolved.id) continue;
        if (myName !== null && thread.stitches.some((stitch) => stitch.ownerPenName === myName)) {
          continue;
        }
        const opening = thread.stitches.find(isServedStitch);
        if (opening === undefined) continue;
        if (blocked.has(`${thread.id}:${opening.hand}`)) continue;
        cards.push({ threadId: thread.id, text: opening.text });
      }
      cards.sort(
        (a, b) =>
          hashString(`${date}:${viewer}:${resolved.id}:${a.threadId}`) -
            hashString(`${date}:${viewer}:${resolved.id}:${b.threadId}`) ||
          (a.threadId < b.threadId ? -1 : a.threadId > b.threadId ? 1 : 0),
      );
      return cards.slice(0, DAILY_WALL_MAX);
    },

    async fetchFeedPage(kind, cursor, opts) {
      // Paged projection over the same ordering the snapshot feeds use
      // (open/knotted/following), sliced by cursor; cards assemble over
      // the reader-visible set exactly as plan 06's serialize will.
      // First-page exclusion (U6): picks already shown above the feed
      // stay out of page one — deferred to the end of the ordering, not
      // dropped (no pick is ever lost from the feed). The offset cursor
      // rides over that ordering, so the exclusion set travels inside
      // later cursors ("<offset>|<id>,<id>"); filtering only page one
      // would shift every later offset and skip threads outright.
      const snapState = snap(state);
      const allThreads =
        kind === "knotted"
          ? knottedFeed(snapState)
          : kind === "following"
            ? followingFeed(snapState)
            : openFeed(snapState);
      const cursorExclude =
        cursor !== undefined && cursor.includes("|") ? cursor.slice(cursor.indexOf("|") + 1).split(",").filter(Boolean) : undefined;
      const exclude = cursor === undefined ? opts?.excludeThreadIds : cursorExclude;
      const threads =
        exclude !== undefined && exclude.length > 0
          ? [
              ...allThreads.filter((thread) => !exclude.includes(thread.id)),
              ...allThreads.filter((thread) => exclude.includes(thread.id)),
            ]
          : allThreads;
      const { page, nextCursor } = pageOf(threads, cursor);
      return {
        cards: page.map((thread) =>
          feedCardForThread(thread, visibleStitches(thread, snapState.me)),
        ),
        nextCursor:
          nextCursor !== null && exclude !== undefined && exclude.length > 0
            ? `${nextCursor}|${exclude.join(",")}`
            : nextCursor,
      };
    },

    async fetchThread(id) {
      const thread = snap(state).threads.find((entry) => entry.id === id);
      return thread ?? null;
    },

    async fetchHandMarksByIds(markIds) {
      // D-51 public lookup, sim arm: only marks pinned on named
      // stitches resolve (a cleared mark's pins are nulled in snap,
      // so it never resolves here either).
      const wanted = new Set(markIds);
      const found = new Map<string, HandMark>();
      for (const thread of snap(state).threads) {
        for (const stitch of thread.stitches) {
          if (stitch.signature !== "named" || !stitch.handMark) continue;
          if (wanted.has(stitch.handMark.id) && !found.has(stitch.handMark.id)) {
            found.set(stitch.handMark.id, clone(stitch.handMark));
          }
        }
      }
      return [...new Set(markIds)].flatMap((id) => {
        const mark = found.get(id);
        return mark === undefined ? [] : [mark];
      });
    },

    async fetchMyAnonymousThreads() {
      const snapshot = snap(state);
      if (snapshot.me === null) {
        return [];
      }
      // Latest anonymous stitch first (the /me surface order).
      const latestAnonymous = (thread: Thread): number => {
        let latest = 0;
        for (const stitch of thread.stitches) {
          if (stitch.isMine && stitch.signature === "anonymous") {
            const at = Date.parse(stitch.createdAt);
            if (!Number.isNaN(at) && at > latest) {
              latest = at;
            }
          }
        }
        return latest;
      };
      return snapshot.threads
        .filter((thread) =>
          thread.stitches.some(
            (stitch) => stitch.isMine && stitch.signature === "anonymous",
          ),
        )
        .sort((a, b) => {
          const byTime = latestAnonymous(b) - latestAnonymous(a);
          return byTime !== 0 ? byTime : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
    },

    async fetchProfilePage(penName, cursor) {
      ensureDailySnapshot(state);
      const stats = state.publicStatsSnapshot?.[penName];
      const profile = writerProfile(
        snap(state),
        penName,
        stats === undefined ? null : clone(stats),
        state.profileNotes?.[penName] ?? null,
      );
      if (profile === null) return { profile: null, nextCursor: null };
      const { page, nextCursor } = pageOf(profile.threads, cursor);
      return { profile: { ...profile, threads: page }, nextCursor };
    },

    async fetchNotificationsPage(cursor) {
      const { page, nextCursor } = pageOf(snap(state).notifications, cursor);
      return { notifications: page, nextCursor };
    },

    async getInviteCandidates(threadId): Promise<InviteCandidate[]> {
      if (!state.threads.some((entry) => entry.id === threadId)) {
        throw new StitchedError("not-found", "thread not found");
      }
      const snapState = snap(state);
      const thread = snapState.threads.find((entry) => entry.id === threadId);
      if (thread === undefined || snapState.me === null) return [];
      return inviteCandidatesForThread(snapState, thread).map((penName) => {
        // The recent line is the candidate's latest named stitch in
        // this thread, lead-cut; followed writers who never wrote
        // here get null (plan 04 contract).
        let latest: Stitch | undefined;
        for (const stitch of thread.stitches) {
          if (stitch.signature === "named" && stitch.penName === penName) {
            latest = stitch;
          }
        }
        return {
          penName,
          recentLine: latest === undefined ? null : recentLineOf(latest.text),
        };
      });
    },

    async fetchSeed() {
      return { word: state.seed, gloss: SEED_GLOSSES[state.seed] ?? null };
    },

    async fetchSentInvites() {
      if (state.me === null) return [];
      const myName = state.me.penName;
      return sentInvites
        .filter((entry) => entry.invitedBy === myName)
        .map(({ threadId, penName }) => ({ threadId, penName }));
    },

    async suggestTags(prefix) {
      // Scoped to the reader-visible corpus (privacy F17): the
      // session's languages and blocks filter exactly as in search.
      return suggestTagsFromThreads(searchProjection(), prefix, {
        readLanguages: state.readLanguages ?? [],
        blockedHands: state.me?.blockedHands ?? [],
      });
    },

    async setReadLanguages(langs) {
      const normalized = normalizeReadLanguages(langs ?? []);
      const draft = freshDraft();
      draft.readLanguages = [...normalized];
      if (draft.me !== null) draft.me.readLanguages = [...normalized];
      commit(draft);
    },

    async getMyStats() {
      return computeMyStats(snap(state), state.keepsBy ?? {});
    },

    async getPrivateStats() {
      return computePrivateStats(snap(state), state.keepsBy ?? {});
    },

    async toggleFollow(penName) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const name = penName.trim();
      if (name === "") throw new StitchedError("invalid-pen-name", "pen name is empty");
      if (name === me.penName) {
        throw new StitchedError("not-allowed", "you cannot follow yourself");
      }
      // Following an unknown or publicly invisible name refuses with
      // the generic code and no oracle text (D-25); unfollowing a
      // writer I already follow always works.
      if (!me.following.includes(name)) {
        const visible = draft.threads.some((entry) => {
          const opening = entry.stitches[0];
          if (
            opening !== undefined &&
            me.blockedHands.some(
              (blocked) => blocked.threadId === entry.id && blocked.hand === opening.hand,
            )
          ) {
            return false;
          }
          return entry.stitches.some(
            (stitch) => stitch.signature === "named" && stitch.penName === name,
          );
        });
        if (!visible) {
          throw new StitchedError("not-allowed", "unknown pen name");
        }
      }
      me.following = me.following.includes(name)
        ? me.following.filter((entry) => entry !== name)
        : [...me.following, name];
      commit(draft);
    },

    async block({ threadId, hand }) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      const handStitches = thread.stitches.filter((stitch) => stitch.hand === hand);
      if (handStitches.length === 0) {
        throw new StitchedError("not-allowed", "no such hand in this thread");
      }
      if (handStitches.some((stitch) => stitch.ownerPenName === me.penName)) {
        throw new StitchedError("not-allowed", "you cannot block your own hand");
      }
      const exists = me.blockedHands.some(
        (entry) => entry.threadId === threadId && entry.hand === hand,
      );
      if (!exists) me.blockedHands = [...me.blockedHands, { threadId, hand }];
      commit(draft);
    },

    async requestSecondRead({ text, threadId }: { text: string; threadId: string }) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      validateStitchWords(text, me, snapshotThread(draft, thread));
      draft.moderation ??= emptySimModerationState();
      draft.moderation.secondReads = [
        ...(draft.moderation.secondReads ?? []),
        {
          id: randomId("secondread"),
          text: text.trim(),
          threadId,
          form: thread.form,
          status: "pending" as const,
        },
      ].slice(-100);
      recordModerationAttempt(
        draft,
        null,
        {
          disposition: "hold",
          tier1: null,
          screens: { mash: false, spam: false, legal: false, repeatBucket: "none" },
          errorName: null,
        },
        thread.form,
        "hold",
      );
      commitPublish(draft);
    },

    async report(stitchId) {
      const draft = freshDraft();
      requireMe(draft);
      const found = draft.threads.some((thread) =>
        thread.stitches.some((stitch) => stitch.id === stitchId),
      );
      if (!found) throw new StitchedError("not-found", "stitch not found");
      if (draft.reportedStitchIds.includes(stitchId)) {
        throw new StitchedError("not-allowed", "already reported");
      }
      draft.reportedStitchIds = [...draft.reportedStitchIds, stitchId].slice(-200);
      commit(draft);
    },

    async markNotificationsRead() {
      if (!state.notifications.some((entry) => !entry.read)) return;
      const draft = clone(state);
      draft.notifications = draft.notifications.map((entry) => ({
        ...entry,
        read: true,
      }));
      commit(draft);
    },

    async markThreadRead(threadId) {
      await enqueueWrite(`read:${threadId}`, () => {
        const draft = freshDraft();
        const me = requireMe(draft);
        const thread = findThread(draft, threadId);
        const last = thread.stitches[thread.stitches.length - 1];
        if (last === undefined) return;
        if (me.lastReadStitchIds?.[threadId] === last.id) return;
        markReadUpTo(me, threadId, last.id);
        commit(draft);
      });
    },

    async setHandMark(mark) {
      const draft = freshDraft();
      const me = requireMe(draft);
      if (mark === null) {
        // Clearing is the one retroactive act: the mark leaves my profile
        // and every stitch of mine, going forward and already written.
        me.handMarkRef = null;
        for (const thread of draft.threads) {
          for (const stitch of thread.stitches) {
            if (stitch.ownerPenName === me.penName) {
              stitch.handMarkRef = null;
            }
          }
        }
        commit(draft);
        return;
      }
      validateHandMarkInput(mark);
      // Redoing never rewrites the past: past stitches keep the version
      // they pinned; only future named stitches pin this new one.
      me.handMarkRef = registerMark(draft, {
        id: randomId("handmark"),
        width: mark.width,
        height: mark.height,
        strokes: clone(mark.strokes),
        createdAt: stampIso(draft.now),
      });
      commit(draft);
    },

    async setProfileNote(note) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const normalized = normalizeProfileNote(note);
      if (profileNoteProblem(normalized) !== null) {
        throw new StitchedError("too-long", "that note is too long");
      }
      if (normalized !== null) {
        // The same fake tier 1 stitches ride (plan 20), before any
        // state mutates: a reject or quarantine refuses the save.
        const tier1Input = {
          candidateText: normalized,
          previousText: null,
          sameHandAsPrevious: false,
          form: "fragment",
        };
        const outcome = await moderateSimAtWrite(
          fakeModerator,
          tier1Input,
          simScreenFlags(tier1Input, {
            writerRecentTexts: writerRecentTexts(draft, me.penName),
          }),
        );
        if (outcome.disposition === "reject" || outcome.disposition === "quarantine") {
          throw new StitchedError("not-a-stitch", "this note could not be saved as written");
        }
      }
      me.profileNote = normalized;
      draft.profileNotes ??= seededProfileNotes();
      if (normalized === null) {
        delete draft.profileNotes[me.penName];
      } else {
        draft.profileNotes[me.penName] = normalized;
      }
      commit(draft);
    },

    async saveDraft(draft) {
      const key = draftKeyOf(draft);
      const queueKey = key.kind === "stitch" ? `draft:stitch:${key.threadId}` : "draft:new-thread";
      await enqueueWrite(queueKey, () => {
        // Per-identity buckets (privacy F11): reads and writes touch
        // only the current owner's drafts.
        const owner = draftOwnerKey(state.me);
        const mine = state.draftsByOwner?.[owner] ?? [];
        const existing = mine.find((entry) => draftMatchesKey(entry, key));
        const resting: Draft = { ...draft, updatedAt: new Date().toISOString() };
        if (draftIsEmpty(resting)) {
          // Saving nothing rests nothing; only a real change commits.
          if (existing === undefined) return;
          const next = freshDraft();
          next.draftsByOwner = {
            ...next.draftsByOwner,
            [owner]: mine.filter((entry) => !draftMatchesKey(entry, key)),
          };
          commit(next);
          return;
        }
        if (existing !== undefined && sameDraftContent(existing, resting)) return;
        const next = freshDraft();
        const stamped: Draft = { ...resting, updatedAt: next.now };
        next.draftsByOwner = {
          ...next.draftsByOwner,
          [owner]: [...mine.filter((entry) => !draftMatchesKey(entry, key)), stamped].slice(
            -MAX_DRAFTS,
          ),
        };
        commit(next);
      });
    },

    async discardDraft(key) {
      const queueKey = key.kind === "stitch" ? `draft:stitch:${key.threadId}` : "draft:new-thread";
      await enqueueWrite(queueKey, () => {
        const owner = draftOwnerKey(state.me);
        const mine = state.draftsByOwner?.[owner] ?? [];
        if (!mine.some((entry) => draftMatchesKey(entry, key))) return;
        const next = freshDraft();
        next.draftsByOwner = {
          ...next.draftsByOwner,
          [owner]: mine.filter((entry) => !draftMatchesKey(entry, key)),
        };
        commit(next);
      });
    },

    setPersistenceHandler(handler) {
      persistenceHandler = handler;
    },

    hydrate() {
      if (hydrated) return;
      hydrated = true;
      const { stored: loaded, notice, legacy } = loadPersisted();
      if (notice !== null) {
        persistenceHandler?.(notice);
      }
      if (loaded !== null) {
        state = loaded.state;
        seq = loaded.seq;
        dayOffsetDays = loaded.dayOffsetDays;
        autoActivity = loaded.autoActivity;
        identities = loaded.identities;
        openingsIndex = loaded.openingsIndex;
        sentInvites = loaded.invites.slice(-MAX_SENT_INVITES);
        emailPreferencesByPenName = loaded.emailPreferencesByPenName ?? {};
        emailPreferences = normalizeSimEmailPreferences(
          state.me !== null
            ? (emailPreferencesByPenName[state.me.penName] ?? DEFAULT_EMAIL_PREFERENCES)
            : DEFAULT_EMAIL_PREFERENCES,
        );
        for (const thread of state.threads) {
          for (const stitch of thread.stitches) {
            if (stitch.ownerPenName === undefined) {
              stitch.ownerPenName = stitch.penName;
            }
          }
        }
        state.ready = true;
        const draft = clone(state);
        applyNow(draft);
        draft.ready = true;
        state = draft;
        // Seed-merge (seedmerge): legacy migrations and existing v8
        // worlds alike gain any seed thread they lack, timestamped
        // relative to now exactly as a fresh world builds them. The
        // persist below writes the merged world back under the v8 keys.
        mergeMissingSeedThreads(state, new Date(state.now));
        snapshot = snap(state);
      } else {
        state = buildSeedState(nowDate());
        identities = {};
        sentInvites = [];
        emailPreferencesByPenName = {};
        emailPreferences = { ...DEFAULT_EMAIL_PREFERENCES };
        // A fresh reader starts from the browser's languages (decision 3);
        // a migrated reader keeps the all-languages list they loaded with.
        state.readLanguages = browserReadLanguages();
        state.ready = true;
        snapshot = snap(state);
      }
      startTick();
      scheduleAmbient();
      scheduleInviteTimer();
      persist();
      if (legacy) {
        // The migrated state now lives under the v8 keys (code#3); the
        // legacy copies must not resurrect as a second, older world.
        for (const key of LEGACY_STORAGE_KEYS) {
          try {
            globalThis.localStorage?.removeItem(key);
          } catch {
            // ignore unavailable storage
          }
        }
      }
      emit();
    },

    dispose() {
      clearTick();
      clearAmbient();
      clearInviteTimer();
      clearReplies();
      if (hydrated) {
        persist();
        rotateBackup();
      }
      hydrated = false;
    },

    reset() {
      clearTick();
      clearAmbient();
      clearInviteTimer();
      clearReplies();
      writeQueues.clear();
      try {
        globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
        globalThis.localStorage?.removeItem(SIM_BACKUP_KEY);
        globalThis.localStorage?.removeItem(SIM_QUARANTINE_KEY);
        globalThis.localStorage?.removeItem("st-sim-v7");
        globalThis.localStorage?.removeItem("st-sim-v7-backup");
        globalThis.localStorage?.removeItem("st-sim-v7-quarantine");
        globalThis.localStorage?.removeItem("st-sim-v6");
        globalThis.localStorage?.removeItem("st-sim-v6-backup");
        globalThis.localStorage?.removeItem("st-sim-v6-quarantine");
        globalThis.localStorage?.removeItem("st-sim-v5");
        globalThis.localStorage?.removeItem("st-sim-v5-backup");
        globalThis.localStorage?.removeItem("st-sim-v5-quarantine");
        globalThis.localStorage?.removeItem("st-sim-v4");
        globalThis.localStorage?.removeItem("st-sim-v4-backup");
      } catch {
        // ignore unavailable storage
      }
      seq = 1;
      dayOffsetDays = 0;
      autoActivity = true;
      identities = {};
      openingsIndex = 0;
      sentInvites = [];
      emailPreferencesByPenName = {};
      emailPreferences = { ...DEFAULT_EMAIL_PREFERENCES };
      state = buildSeedState(nowDate());
      if (hydrated) state.readLanguages = browserReadLanguages();
      state.ready = hydrated;
      snapshot = snap(state);
      persist();
      emit();
      if (hydrated) {
        startTick();
        scheduleAmbient();
        scheduleInviteTimer();
      }
    },

    async signInRandom() {
      await client.signIn({ penName: randomPenName(state.me?.penName ?? null) });
    },

    setAutoActivity(on) {
      autoActivity = on;
      if (!on) {
        clearAmbient();
        clearInviteTimer();
        clearReplies();
      } else {
        scheduleAmbient();
        scheduleInviteTimer();
      }
      persist();
    },

    isAutoActivityOn() {
      return autoActivity;
    },

    stitchLatestMineNow() {
      if (state.me === null) return false;
      const myName = state.me.penName;
      let target: InternalThread | null = null;
      let targetTime = -Infinity;
      for (const thread of state.threads) {
        for (const stitch of thread.stitches) {
          if (stitch.ownerPenName === myName) {
            const time = Date.parse(stitch.createdAt);
            if (time >= targetTime) {
              targetTime = time;
              target = thread;
            }
          }
        }
      }
      if (target === null) return false;
      const draft = clone(state);
      applyNow(draft);
      const draftThread = draft.threads.find((entry) => entry.id === target.id);
      if (!draftThread) return false;
      if (!addFakeStitch(draft, draftThread)) return false;
      commit(draft);
      return true;
    },

    stitchWhileIWriteNow() {
      // Strands (ST0): someone stitches while the reader writes — one
      // stitch onto the newest open end of the maximal seed thread, so
      // a composer aimed at that end collides (`thread-moved`) on
      // publish. Falls back to any open split thread, then any open
      // thread, under the same rules as any ambient stitch.
      const draft = clone(state);
      applyNow(draft);
      const thread =
        draft.threads.find(
          (entry) => entry.title === "What the Loom Kept" && entry.knottedAt === null,
        ) ??
        draft.threads.find((entry) => entry.knottedAt === null && strandPaths(entry).length > 1) ??
        draft.threads.find((entry) => entry.knottedAt === null && entry.stitches.length > 0);
      if (thread === undefined) return false;
      const openEnd = openStrandEnds(thread)[0];
      if (openEnd === undefined) return false;
      const parent = openEnd.end;
      const candidates = ["joost v.", "marrow", "sabel", "otto brunn", "wren adler"].filter(
        (penName) => {
          if (draft.me !== null && penName === draft.me.penName) return false;
          if (parent.ownerPenName === penName) return false;
          const hand = handOfWriter(thread, penName);
          if (hand !== null && hand === parent.hand) return false;
          if (
            hand !== null &&
            thread.stitches.filter((stitch) => stitch.hand === hand).length >=
              MAX_STITCHES_PER_HAND
          ) {
            return false;
          }
          return true;
        },
      );
      const penName = candidates[0];
      if (penName === undefined) return false;
      const lines = [
        "i tied off the loose warp while the shed was quiet, and left the knot where your hands would find it.",
        "the warp sang once, softly, when the wind came through the shed door.",
        "i left the shuttle where her hand would expect it, mid-row, waiting.",
      ];
      const text = lines[thread.stitches.length % lines.length] ?? lines[0];
      if (text === undefined) return false;
      const existingHand = handOfWriter(thread, penName);
      const signature: Signature =
        existingHand === null
          ? "named"
          : (thread.stitches.find((stitch) => stitch.hand === existingHand)?.signature ?? "named");
      const stitch: InternalStitch = {
        id: randomId("stitch"),
        threadId: thread.id,
        hand: existingHand ?? randomId("hand"),
        signature,
        penName: signature === "named" ? penName : null,
        isMine: false,
        handMarkRef: pinnedMarkRef(draft, signature, fakeHandMarkFor(penName)),
        ownerPenName: penName,
        text,
        createdAt: stampIso(draft.now),
        parentStitchId: parent.id,
      };
      thread.stitches.push(stitch);
      if (draft.me !== null && pathHasOwner(thread, stitch.id, draft.me.penName)) {
        pushNotification(draft, "stitched", thread.id, stitch.penName, stitch.id);
      }
      markCapKnottedEnds(thread);
      if (allStrandsKnotted(thread)) {
        thread.knottedAt = stampIso(draft.now);
        maybeNotifyKnotted(draft, thread, penName);
      }
      commit(draft);
      return true;
    },

    stitchOpenedThreadNow() {
      if (state.me === null) return false;
      const reads = state.me.lastReadStitchIds ?? {};
      const candidates = state.threads
        .filter(
          (thread) =>
            reads[thread.id] !== undefined &&
            thread.knottedAt === null &&
            !isFull(thread) &&
            thread.stitches.length > 0 &&
            !thread.stitches.some((stitch) => stitch.ownerPenName === state.me?.penName),
        )
        .sort((a, b) => {
          const lastA = a.stitches[a.stitches.length - 1];
          const lastB = b.stitches[b.stitches.length - 1];
          return Date.parse(lastB?.createdAt ?? "") - Date.parse(lastA?.createdAt ?? "");
        });
      if (candidates.length === 0) return false;
      const draft = clone(state);
      applyNow(draft);
      for (const candidate of candidates) {
        const thread = draft.threads.find((entry) => entry.id === candidate.id);
        if (thread !== undefined && addFakeStitch(draft, thread)) {
          commit(draft);
          return true;
        }
      }
      return false;
    },

    inviteMeNow() {
      if (state.me === null) return false;
      const draft = clone(state);
      applyNow(draft);
      if (!addInviteToMe(draft)) return false;
      commit(draft);
      return true;
    },

    newThreadArrivesNow() {
      const draft = clone(state);
      applyNow(draft);
      if (!addNewThread(draft)) return false;
      commit(draft);
      return true;
    },

    knotRandomOpenThreadImIn() {
      if (state.me === null) return false;
      const myName = state.me.penName;
      const candidates = state.threads.filter(
        (thread) =>
          thread.knottedAt === null && !isFull(thread) && threadHasMine(thread, myName),
      );
      if (candidates.length === 0) return false;
      const picked =
        candidates[Math.floor(Math.random() * candidates.length)] ?? candidates[0];
      const draft = clone(state);
      applyNow(draft);
      const thread = draft.threads.find((entry) => entry.id === picked.id);
      if (!thread) return false;
      // The panel knots the whole thread: every current strand end.
      thread.knottedStrandEndIds = strandPaths(thread).flatMap((path) => {
        const end = path[path.length - 1];
        return end === undefined ? [] : [end.id];
      });
      thread.knottedAt = stampIso(draft.now);
      maybeNotifyKnotted(draft, thread, null);
      commit(draft);
      return true;
    },

    giveWritingHistory() {
      if (state.me === null) return;
      const draft = clone(state);
      applyNow(draft);
      if (draft.me === null) return;
      draft.me.keptDates = [
        ...new Set([...draft.me.keptDates, ...fakeHistory(todayString())]),
      ].sort();
      // UXME-09: plant a matching set of stitches so the live counts
      // on /me agree with the fabricated kept days (once only, and
      // never two in a row by this hand in one thread).
      const myName = draft.me.penName;
      const alreadyMine = draft.threads.some((thread) =>
        thread.stitches.some((stitch) => stitch.ownerPenName === myName),
      );
      if (!alreadyMine) {
        const open = draft.threads.filter(
          (thread) =>
            thread.knottedAt === null &&
            !isFull(thread) &&
            !thread.stitches.some((stitch) => stitch.ownerPenName === myName),
        );
        const namedTarget = open[0];
        const anonTarget = open[1];
        const plant = (
          thread: InternalThread,
          signature: "named" | "anonymous",
          text: string,
          daysAgo: number,
        ): void => {
          const last = thread.stitches[thread.stitches.length - 1];
          thread.stitches.push({
            id: randomId("stitch"),
            threadId: thread.id,
            hand: randomId("hand"),
            signature,
            penName: signature === "named" ? myName : null,
            isMine: false,
            handMarkRef: null,
            ownerPenName: myName,
            text,
            createdAt: truncateToMinute(
              new Date(Date.parse(draft.now) - daysAgo * 86_400_000),
            ).toISOString(),
            parentStitchId: last?.id ?? null,
          });
        };
        if (namedTarget !== undefined) {
          plant(
            namedTarget,
            "named",
            "the light came back slowly over the roofs and stayed.",
            3,
          );
        }
        if (anonTarget !== undefined) {
          plant(
            anonTarget,
            "anonymous",
            "i left the page open until the kettle boiled, then wrote one line.",
            6,
          );
        }
      }
      commit(draft);
    },

    skipToTomorrow() {
      dayOffsetDays += 1;
      const draft = clone(state);
      applyNow(draft);
      commit(draft);
    },

    skipDayWithoutWriting() {
      dayOffsetDays += 2;
      const draft = clone(state);
      applyNow(draft);
      commit(draft);
    },

    refillSpool() {
      if (state.me === null) return;
      const draft = clone(state);
      if (draft.me !== null) {
        draft.me.wordsUsedToday = 0;
        draft.me.spoolByUnit = { word: 0, char: 0 };
      }
      commit(draft);
    },
  };

  return client;
}
