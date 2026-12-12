// Pure product rules from docs/CONCEPT.md. No React, no I/O.
import type { ClientState, HandMark, Me, Stitch, Thread, HandId, WriterProfile } from "./types";

export const SPOOL_WORDS = 100;
export const STITCH_MAX_WORDS = 50;
export const STITCH_MAX_GRAPHEMES = 400;
export const THREAD_MAX_STITCHES = 10;
export const THREAD_MAX_WORDS = 500;
export const KNOT_MIN_STITCHES = 3;
export const MAX_STITCHES_PER_HAND = 2;
export const TITLE_MAX_WORDS = 6;
export const FREEZES_PER_MONTH = 2;
export const THREAD_COLORS = 6;

export type StitchBlock = "signed-out" | "knotted" | "twice-in-row" | "max-per-hand" | "no-words";

function hasLetterOrDigit(token: string): boolean {
  return /[\p{L}\p{N}]/u.test(token);
}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Number of grapheme clusters (what a reader sees as one character). */
export function countGraphemes(text: string): number {
  return Array.from(graphemeSegmenter.segment(text)).length;
}

// Separators the word segmenter keeps inside one segment, so many words could
// hide in a single token: invisible joiners (ZWSP, ZWJ, word joiner, BOM, soft
// hyphen), underscores, and letter-run punctuation (dot, colon, middle dots).
// Breaking them between letter runs (or digit runs too, for joiners and
// underscores) stops the fusion. ZWNJ (U+200C) is deliberately left alone: it
// sits inside ordinary Persian and Arabic words, and the over-long segment
// rule in countWords still bounds any chain built from it.
const FUSION_BETWEEN_LETTERS =
  /(?<=\p{L})[\u00AD\u00B7\u0387\u200B\u200D\u2060\uFEFF.:_\uFF1A](?=\p{L})/gu;
const FUSION_BETWEEN_RUNS =
  /(?<=[\p{L}\p{N}])[\u00AD\u200B\u200D\u2060\uFEFF_](?=[\p{L}\p{N}])/gu;

const EMOJI_SEGMENT = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

/** A segment longer than this many graphemes counts as ceil(len / 12) words. */
const LONG_SEGMENT_GRAPHEMES = 30;
const LONG_SEGMENT_GRAPHEMES_PER_WORD = 12;

/**
 * Render-time only: fold runs of 3+ empty lines down to one empty line, so a
 * poem stitch cannot open a scroll-chasm. Stored text is never changed.
 */
export function collapseBlankLines(text: string): string {
  return text.replace(/\r?\n[ \t]*(?:\r?\n[ \t]*){3,}/g, "\n\n");
}

function formatLocalDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftDate(dateStr: string, deltaDays: number): string {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  return formatLocalDate(new Date(year, month - 1, day + deltaDays));
}

/** FNV-1a hash, for stable pseudo-random ordering within a day. */
function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Words by Intl.Segmenter word segments: the segmenter already breaks at
 * spaces, hyphens, dashes and most punctuation; fusion separators it keeps
 * inside a segment are broken first (see FUSION_BETWEEN_LETTERS). A segment
 * over about 30 graphemes counts as ceil(len / 12) words, so one huge fused
 * token cannot pass as a single word. Emoji segments are not word-like in
 * the segmenter, so an emoji segment counts as a word in its own right.
 */
export function countWords(text: string): number {
  const prepared = text
    .replace(FUSION_BETWEEN_LETTERS, " ")
    .replace(FUSION_BETWEEN_RUNS, " ");
  let count = 0;
  for (const part of wordSegmenter.segment(prepared)) {
    if (!part.isWordLike && !EMOJI_SEGMENT.test(part.segment)) {
      continue;
    }
    const graphemes = countGraphemes(part.segment);
    count +=
      graphemes > LONG_SEGMENT_GRAPHEMES
        ? Math.ceil(graphemes / LONG_SEGMENT_GRAPHEMES_PER_WORD)
        : 1;
  }
  return count;
}

export function localDate(iso: string): string {
  return formatLocalDate(new Date(iso));
}

export function wordsLeftToday(me: Me | null): number {
  if (me === null) {
    return 0;
  }
  return Math.max(0, SPOOL_WORDS - me.wordsUsedToday);
}

/** True once I have published today (local day of `nowIso`); the seal holds until local midnight. */
export function keptToday(me: Me | null, nowIso: string): boolean {
  if (me === null) {
    return false;
  }
  return me.keptDates.includes(localDate(nowIso));
}

export function threadWords(thread: Thread): number {
  let total = 0;
  for (const stitch of thread.stitches) {
    total += countWords(stitch.text);
  }
  return total;
}

export function myHand(thread: Thread): HandId | null {
  for (const stitch of thread.stitches) {
    if (stitch.isMine) {
      return stitch.hand;
    }
  }
  return null;
}

export function isFull(thread: Thread): boolean {
  return (
    thread.stitches.length >= THREAD_MAX_STITCHES ||
    threadWords(thread) >= THREAD_MAX_WORDS
  );
}

export function canAddStitch(
  thread: Thread,
  me: Me | null,
): { ok: true } | { ok: false; reason: StitchBlock } {
  if (me === null) {
    return { ok: false, reason: "signed-out" };
  }
  if (thread.knottedAt !== null || isFull(thread)) {
    return { ok: false, reason: "knotted" };
  }
  const last = thread.stitches[thread.stitches.length - 1];
  if (last !== undefined && last.isMine) {
    return { ok: false, reason: "twice-in-row" };
  }
  let myStitches = 0;
  for (const stitch of thread.stitches) {
    if (stitch.isMine) {
      myStitches += 1;
    }
  }
  if (myStitches >= MAX_STITCHES_PER_HAND) {
    return { ok: false, reason: "max-per-hand" };
  }
  if (wordsLeftToday(me) === 0) {
    return { ok: false, reason: "no-words" };
  }
  return { ok: true };
}

export function canKnot(thread: Thread, me: Me | null): boolean {
  if (me === null) {
    return false;
  }
  const opening = thread.stitches[0];
  if (opening === undefined || !opening.isMine) {
    return false;
  }
  if (thread.knottedAt !== null || isFull(thread)) {
    return false;
  }
  return thread.stitches.length >= KNOT_MIN_STITCHES;
}

/** hand -> 1..6, in order of first stitch, cycling after 6 */
export function threadColors(thread: Thread): Map<HandId, number> {
  const colors = new Map<HandId, number>();
  for (const stitch of thread.stitches) {
    if (!colors.has(stitch.hand)) {
      colors.set(stitch.hand, (colors.size % THREAD_COLORS) + 1);
    }
  }
  return colors;
}

export function keptDays(keptDates: string[], todayIso: string): {
  total: number;
  currentRun: number;
  keptToday: boolean;
  freezesLeftThisMonth: number;
  /** every day of today's month: kept, frozen (bridged by a freeze), missed, or future */
  month: { date: string; state: "kept" | "frozen" | "missed" | "future" }[];
} {
  const unique = [...new Set(keptDates)];
  const kept = new Set(unique);
  const today = localDate(todayIso);
  const keptToday = kept.has(today);
  const frozen = new Set<string>();
  let currentRun = 0;

  if (unique.length > 0) {
    let earliest = unique[0];
    for (const date of unique) {
      if (date < earliest) {
        earliest = date;
      }
    }
    // Freezes are allocated chronologically: walking forward from the first
    // kept day, the earliest missed days of a month take that month's freezes.
    // A past day's state therefore never changes as time passes. Frozen days
    // count toward the run. Today, not yet kept, never breaks the run.
    const end = keptToday ? today : shiftDate(today, -1);
    const freezesByMonth = new Map<string, number>();
    let cursor = earliest;
    while (cursor <= end) {
      if (kept.has(cursor)) {
        currentRun += 1;
      } else if (currentRun > 0) {
        const monthKey = cursor.slice(0, 7);
        const used = freezesByMonth.get(monthKey) ?? 0;
        if (used < FREEZES_PER_MONTH) {
          freezesByMonth.set(monthKey, used + 1);
          frozen.add(cursor);
          currentRun += 1;
        } else {
          currentRun = 0;
        }
      } else {
        currentRun = 0;
      }
      cursor = shiftDate(cursor, 1);
    }
  }

  const todayMonth = today.slice(0, 7);
  let frozenThisMonth = 0;
  for (const date of frozen) {
    if (date.slice(0, 7) === todayMonth) {
      frozenThisMonth += 1;
    }
  }

  const year = Number(today.slice(0, 4));
  const monthNumber = Number(today.slice(5, 7));
  const daysInMonth = new Date(year, monthNumber, 0).getDate();
  const month: { date: string; state: "kept" | "frozen" | "missed" | "future" }[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = formatLocalDate(new Date(year, monthNumber - 1, day));
    let state: "kept" | "frozen" | "missed" | "future";
    if (date > today) {
      state = "future";
    } else if (date === today) {
      state = keptToday ? "kept" : "future";
    } else if (kept.has(date)) {
      state = "kept";
    } else if (frozen.has(date)) {
      state = "frozen";
    } else {
      state = "missed";
    }
    month.push({ date, state });
  }

  return {
    total: unique.length,
    currentRun,
    keptToday,
    freezesLeftThisMonth: FREEZES_PER_MONTH - frozenThisMonth,
    month,
  };
}

export type PenNameProblem = "length" | "characters" | "reserved" | "profanity" | "taken";

/** NFC-normalise and trim: decomposed accents (e + combining acute) become the precomposed letter. */
export function normalizePenName(name: string): string {
  return name.normalize("NFC").trim();
}

// Confusable fold for common latin, cyrillic and greek lookalikes, plus the
// digit lookalikes readers swap for letters. Keys are lowercase; the fold is
// applied after lowercasing. l, 1 and dotless letters all fold to i, so a
// name cannot dodge a check by swapping one of them for another.
const CONFUSABLE_FOLD: Record<string, string> = {
  // cyrillic lookalikes
  а: "a", б: "b", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o",
  р: "p", с: "c", т: "t", у: "y", х: "x", ѕ: "s", і: "i", ј: "j", һ: "h",
  ԁ: "d",
  // greek lookalikes
  α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k", μ: "u", ν: "v", ο: "o",
  π: "n", ρ: "p", τ: "t", υ: "u", χ: "x", ω: "w", ϲ: "c",
  // latin and digit lookalikes
  l: "i", "1": "i", ı: "i", ſ: "s", ß: "ss", æ: "ae", œ: "oe",
  "0": "o", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "2": "z",
};

/** Lowercase, fold lookalikes, strip combining marks and invisible characters; separators stay. */
function foldPenName(name: string): string {
  let folded = "";
  for (const ch of normalizePenName(name).toLowerCase()) {
    folded += CONFUSABLE_FOLD[ch] ?? ch;
  }
  return folded
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, "");
}

/**
 * The uniqueness skeleton of a pen name: the fold with every separator
 * removed, so case, accents, spaces and lookalike letters cannot make the
 * same name twice ("MARROW", "mаrrow" and "marrow" share one skeleton).
 */
export function penNameSkeleton(name: string): string {
  return foldPenName(name).replace(/[^\p{L}\p{N}]/gu, "");
}

const RESERVED_PEN_NAME_SKELETONS = new Set([
  "anonymous",
  "admin",
  "administrator",
  "moderator",
  "mod",
  "staff",
  "system",
  "stitched",
  "stitchedthoughts",
  "you",
  "root",
  "support",
  "official",
  "deleted",
]);

// A small profanity and slur list, matched on folded tokens: a token counts
// when it equals a stem, or (for stems of 4+ letters) starts or ends with
// one, so "fuckyou99" and "motherfucker" fail while "scunthorpe" (stem in
// the middle) and "dickens" (no short stem for d-i-c-k) still pass.
const PROFANITY_STEMS = [
  "fuck",
  "fucker",
  "shit",
  "bitch",
  "whore",
  "slut",
  "cunt",
  "pussy",
  "asshole",
  "nigger",
  "nigga",
  "faggot",
  "fag",
  "dyke",
  "retard",
  "porn",
  "sex",
  "ass",
  "cum",
  "tit",
];

function hasProfanity(name: string): boolean {
  const tokens = foldPenName(name)
    .split(/[^\p{L}]+/u)
    .filter((token) => token !== "");
  return tokens.some((token) =>
    PROFANITY_STEMS.some(
      (stem) =>
        token === stem ||
        (stem.length >= 4 && (token.startsWith(stem) || token.endsWith(stem))),
    ),
  );
}

/**
 * null if valid. 3–20 graphemes, letters/digits/space/._- (combining marks
 * allowed where no precomposed form exists), at least one letter or digit.
 * Also rejects reserved names, profanity, and — when takenNames is given —
 * any name whose skeleton matches a taken one.
 */
export function validatePenName(
  name: string,
  takenNames?: Iterable<string>,
): PenNameProblem | null {
  const normalized = normalizePenName(name);
  const graphemes = countGraphemes(normalized);
  if (graphemes < 3 || graphemes > 20) {
    return "length";
  }
  if (!/^[\p{L}\p{M}\p{N} ._-]+$/u.test(normalized) || !hasLetterOrDigit(normalized)) {
    return "characters";
  }
  const skeleton = penNameSkeleton(normalized);
  if (RESERVED_PEN_NAME_SKELETONS.has(skeleton)) {
    return "reserved";
  }
  if (hasProfanity(normalized)) {
    return "profanity";
  }
  if (takenNames !== undefined) {
    for (const taken of takenNames) {
      if (penNameSkeleton(taken) === skeleton) {
        return "taken";
      }
    }
  }
  return null;
}
/** words allowed in the next stitch: min(STITCH_MAX_WORDS, words left today, THREAD_MAX_WORDS - thread words), floored at 0 */
export function stitchWordLimit(thread: Thread, me: Me | null): number {
  return Math.max(
    0,
    Math.min(STITCH_MAX_WORDS, wordsLeftToday(me), THREAD_MAX_WORDS - threadWords(thread)),
  );
}
export function isHandBlocked(me: Me | null, threadId: string, hand: HandId): boolean {
  if (me === null) {
    return false;
  }
  return me.blockedHands.some((entry) => entry.threadId === threadId && entry.hand === hand);
}
/** stitches minus blocked hands' (for display) */
export function visibleStitches(thread: Thread, me: Me | null): Thread["stitches"] {
  return thread.stitches.filter((stitch) => !isHandBlocked(me, thread.id, stitch.hand));
}

/**
 * The full-thread position my reading starts from: the last-read marker
 * when I have opened (or published in) this thread, else my last stitch
 * in it (states written before read markers), else -1 with no claim —
 * a thread I have neither opened nor stitched in has nothing "new".
 * Resolved against the full stitch list so a blocked marker stitch
 * still anchors correctly.
 */
function readCursorIndex(thread: Thread, me: Me | null): number | null {
  if (me === null) {
    return null;
  }
  const markedId = me.lastReadStitchIds?.[thread.id];
  if (markedId === undefined) {
    let mine = -1;
    for (let index = 0; index < thread.stitches.length; index += 1) {
      if (thread.stitches[index]?.isMine) {
        mine = index;
      }
    }
    return mine >= 0 ? mine : null;
  }
  const at = thread.stitches.findIndex((stitch) => stitch.id === markedId);
  // A marker whose stitch has left the thread anchors at the start:
  // everything visible after it counts as unseen rather than nothing.
  return at >= 0 ? at : -1;
}

/**
 * Visible stitches I have not yet seen in this thread (after my last-read
 * marker, never my own), in thread order. Empty when I have neither
 * opened nor stitched in the thread, or when nothing has moved since.
 */
export function unseenStitches(thread: Thread, me: Me | null): Stitch[] {
  const cursor = readCursorIndex(thread, me);
  if (cursor === null || me === null) {
    return [];
  }
  const unseen: Stitch[] = [];
  for (let index = cursor + 1; index < thread.stitches.length; index += 1) {
    const stitch = thread.stitches[index];
    if (stitch !== undefined && !stitch.isMine && !isHandBlocked(me, thread.id, stitch.hand)) {
      unseen.push(stitch);
    }
  }
  return unseen;
}

/**
 * Index (within the visible stitch list) of the first unseen stitch,
 * or null when nothing in this thread is new to me.
 */
export function firstUnseenStitchIndex(thread: Thread, me: Me | null): number | null {
  const unseen = unseenStitches(thread, me);
  const first = unseen[0];
  if (first === undefined) {
    return null;
  }
  return visibleStitches(thread, me).findIndex((stitch) => stitch.id === first.id);
}

/** A thread leaves every feed only when its opening stitch is by a blocked hand. */
function openingBlocked(thread: Thread, me: Me | null): boolean {
  const opening = thread.stitches[0];
  return opening !== undefined && isHandBlocked(me, thread.id, opening.hand);
}

/**
 * Which stretch of a thread's life an open thread sits in, for feed
 * ordering only. Internal vocabulary: no bucket name, stitch count or
 * promotion state is ever shown to a reader (CONCEPT.md, idea 5).
 */
export type OpenBucket = "just-opened" | "moving" | "nearly-knotted";

/** Stitches at or below this count are just opened (the opening, plus one reply). */
export const OPEN_BUCKET_JUST_OPENED_MAX = 2;
/** Ageing promotion: idle at least this many whole local days... */
export const OPEN_AGEING_IDLE_DAYS = 3;
/** ...with at least this many stitches gets the front of its bucket queue. */
export const OPEN_AGEING_MIN_STITCHES = 3;

/**
 * The bucket of an open thread: 1-2 stitches is just opened, 3 up to three
 * short of the cap is moving, and the last three slots before the cap are
 * nearly knotted. The boundaries ride on THREAD_MAX_STITCHES, so the
 * nearly-knotted bucket is always the final stretch before auto-knotting.
 */
export function openBucket(thread: Thread): OpenBucket {
  if (thread.stitches.length <= OPEN_BUCKET_JUST_OPENED_MAX) {
    return "just-opened";
  }
  if (thread.stitches.length >= THREAD_MAX_STITCHES - 3) {
    return "nearly-knotted";
  }
  return "moving";
}

/** Whole local days from `iso` to `nowIso`, or null when either date is unparsable. */
export function idleLocalDays(lastStitchIso: string, nowIso: string): number | null {
  const dayNumber = (iso: string): number | null => {
    const date = localDate(iso);
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const day = Number(date.slice(8, 10));
    if (!Number.isFinite(year + month + day) || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
  };
  const from = dayNumber(lastStitchIso);
  const to = dayNumber(nowIso);
  return from === null || to === null ? null : to - from;
}

/**
 * Ageing promotion: a thread with 3+ stitches whose last stitch landed at
 * least 3 whole local days ago has rested long enough to stop sinking.
 * Whole calendar days (not elapsed hours) keep the answer fixed within a
 * day, so a thread never jumps the queue mid-reading.
 */
export function isAgeingPromoted(thread: Thread, nowIso: string): boolean {
  if (thread.stitches.length < OPEN_AGEING_MIN_STITCHES) {
    return false;
  }
  const last = thread.stitches[thread.stitches.length - 1];
  if (last === undefined) {
    return false;
  }
  const idle = idleLocalDays(last.createdAt, nowIso);
  return idle !== null && idle >= OPEN_AGEING_IDLE_DAYS;
}

/** The rotation the Open buckets take turns in: one slot each, in this order. */
const OPEN_BUCKET_ROTATION: readonly OpenBucket[] = [
  "just-opened",
  "moving",
  "nearly-knotted",
];

/**
 * The Open feed (idea 5, hybrid interleave): buckets are rotated one slot
 * at a time — just opened, moving, nearly knotted, repeat — so while every
 * bucket still has threads, a third of the slots are fresh, a third are
 * mid-thread, and a third are near the knot; no bucket can starve the
 * others out of sight, and mid-thread threads stop sinking under fresh
 * openings. Within a bucket the order is a hash of the local day, the
 * viewer and the thread id, so the feed is stable for a whole day of
 * reading (same day, same viewer, same data: same order, whenever it is
 * recomputed) and turns over at local midnight; a newly arrived thread
 * slots in by hash without disturbing the order of the rest of its bucket.
 * Ageing-promoted threads head their bucket's queue, so each one reaches
 * a slot in the first rotations of the day. Exhausted buckets are simply
 * passed over. No counts or bucket labels reach the reader.
 */
export function openFeed(state: ClientState): Thread[] {
  const seedDate = localDate(state.now);
  const viewerKey =
    state.me !== null && state.me.id !== ""
      ? state.me.id
      : state.me !== null && state.me.penName !== ""
        ? state.me.penName
        : "signed-out";
  // Reading is always free: list every open, not-full thread regardless of
  // canAddStitch. Only a blocked opening hand removes a thread.
  const eligible = state.threads.filter(
    (thread) =>
      thread.knottedAt === null && !isFull(thread) && !openingBlocked(thread, state.me),
  );
  const hashes = new Map<string, number>();
  for (const thread of eligible) {
    hashes.set(thread.id, hashSeed(`${seedDate}:${viewerKey}:${thread.id}`));
  }
  const byHash = (a: Thread, b: Thread): number => {
    const hashA = hashes.get(a.id) ?? 0;
    const hashB = hashes.get(b.id) ?? 0;
    if (hashA !== hashB) {
      return hashA - hashB;
    }
    if (a.id !== b.id) {
      return a.id < b.id ? -1 : 1;
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? -1 : 1;
    }
    return 0;
  };
  const queues = new Map<OpenBucket, Thread[]>([
    ["just-opened", []],
    ["moving", []],
    ["nearly-knotted", []],
  ]);
  for (const bucket of OPEN_BUCKET_ROTATION) {
    const members = eligible.filter((thread) => openBucket(thread) === bucket);
    const promoted = members
      .filter((thread) => isAgeingPromoted(thread, state.now))
      .sort(byHash);
    const resting = members
      .filter((thread) => !isAgeingPromoted(thread, state.now))
      .sort(byHash);
    queues.set(bucket, [...promoted, ...resting]);
  }
  const cursors = new Map<OpenBucket, number>(
    OPEN_BUCKET_ROTATION.map((bucket) => [bucket, 0]),
  );
  const ordered: Thread[] = [];
  let took = true;
  while (took) {
    took = false;
    for (const bucket of OPEN_BUCKET_ROTATION) {
      const queue = queues.get(bucket) ?? [];
      const cursor = cursors.get(bucket) ?? 0;
      const next = queue[cursor];
      if (next !== undefined) {
        ordered.push(next);
        cursors.set(bucket, cursor + 1);
        took = true;
      }
    }
  }
  return ordered;
}

export function knottedFeed(state: ClientState): Thread[] {
  const knotted = state.threads.filter(
    (thread) => thread.knottedAt !== null && !openingBlocked(thread, state.me),
  );
  knotted.sort((a, b) => {
    const timeA = Date.parse(a.knottedAt ?? "");
    const timeB = Date.parse(b.knottedAt ?? "");
    if (timeA !== timeB) {
      return timeB - timeA;
    }
    return 0;
  });
  return knotted;
}

export function followingFeed(state: ClientState): Thread[] {
  if (state.me === null) {
    return [];
  }
  const following = new Set(state.me.following);
  const matched = state.threads.filter(
    (thread) =>
      !openingBlocked(thread, state.me) &&
      thread.stitches.some(
        (stitch) =>
          stitch.signature === "named" &&
          stitch.penName !== null &&
          following.has(stitch.penName),
      ),
  );
  matched.sort((a, b) => {
    const lastA = a.stitches[a.stitches.length - 1];
    const lastB = b.stitches[b.stitches.length - 1];
    const timeA = lastA === undefined ? 0 : Date.parse(lastA.createdAt);
    const timeB = lastB === undefined ? 0 : Date.parse(lastB.createdAt);
    if (timeA !== timeB) {
      return timeB - timeA;
    }
    return 0;
  });
  return matched;
}

// --- social ---

/** A stitch counts toward a writer's public profile only when it is named and carries that pen name. */
function isNamedBy(stitch: Thread["stitches"][number], penName: string): boolean {
  return stitch.signature === "named" && stitch.penName === penName;
}

/**
 * The writer's current hand mark: for me, my active mark; for anyone else,
 * the mark pinned on their newest named stitch. Anonymous stitches never
 * contribute a mark, even if one is wrongly set on them.
 */
function currentHandMark(
  state: ClientState,
  isMe: boolean,
  newestNamed: { at: number; handMark: HandMark | null } | null,
): HandMark | null {
  if (isMe) {
    return state.me?.handMark ?? null;
  }
  return newestNamed?.handMark ?? null;
}

/** null if the pen name has no named stitches and isn't me */
export function writerProfile(state: ClientState, penName: string): WriterProfile | null {
  const isMe = state.me !== null && state.me.penName === penName;
  let namedStitchCount = 0;
  let newestNamed: { at: number; handMark: HandMark | null } | null = null;
  const matched: { thread: Thread; latestNamedAt: number }[] = [];
  for (const thread of state.threads) {
    let latestNamedAt: number | null = null;
    let threadNamedCount = 0;
    let threadNewest: { at: number; handMark: HandMark | null } | null = null;
    for (const stitch of thread.stitches) {
      if (!isNamedBy(stitch, penName)) {
        continue;
      }
      threadNamedCount += 1;
      const at = Date.parse(stitch.createdAt);
      if (latestNamedAt === null || at > latestNamedAt) {
        latestNamedAt = at;
      }
      if (threadNewest === null || at >= threadNewest.at) {
        threadNewest = { at, handMark: stitch.handMark ?? null };
      }
    }
    if (latestNamedAt !== null && !openingBlocked(thread, state.me)) {
      namedStitchCount += threadNamedCount;
      matched.push({ thread, latestNamedAt });
      if (
        threadNewest !== null &&
        (newestNamed === null || threadNewest.at >= newestNamed.at)
      ) {
        newestNamed = threadNewest;
      }
    }
  }
  if (!isMe && namedStitchCount === 0) {
    return null;
  }
  matched.sort((a, b) => {
    if (a.latestNamedAt !== b.latestNamedAt) {
      return b.latestNamedAt - a.latestNamedAt;
    }
    if (a.thread.id < b.thread.id) {
      return -1;
    }
    if (a.thread.id > b.thread.id) {
      return 1;
    }
    return 0;
  });
  return {
    penName,
    isMe,
    isFollowing: state.me !== null && state.me.following.includes(penName),
    threads: matched.map((entry) => entry.thread),
    namedStitchCount,
    handMark: currentHandMark(state, isMe, newestNamed),
  };
}

/**
 * The closing colophon of a thread: every named hand in order of first
 * appearance, each with the hand mark pinned on that writer's last named
 * stitch in the thread (null when they had no mark then). Writers who only
 * ever stitched anonymously here contribute nothing — no entry, no gap —
 * and an anonymous stitch never contributes a mark, even if one is wrongly
 * set on it.
 */
export function colophon(thread: Thread): { penName: string; handMark: HandMark | null }[] {
  const order: string[] = [];
  const lastPin = new Map<string, HandMark | null>();
  for (const stitch of thread.stitches) {
    if (stitch.signature !== "named" || stitch.penName === null) {
      continue;
    }
    if (!lastPin.has(stitch.penName)) {
      order.push(stitch.penName);
    }
    lastPin.set(stitch.penName, stitch.handMark ?? null);
  }
  return order.map((penName) => ({ penName, handMark: lastPin.get(penName) ?? null }));
}

/** any participant (signed in, has a stitch in it) may invite while the thread is open */
export function canInvite(thread: Thread, me: Me | null): boolean {
  if (me === null) {
    return false;
  }
  if (thread.knottedAt !== null || isFull(thread)) {
    return false;
  }
  return thread.stitches.some((stitch) => stitch.isMine);
}

/**
 * Pen names to suggest for an invite: followed first, then other named writers
 * seen in threads; excludes me and anyone who couldn't stitch next (latest
 * hand, or already 2 stitches). Alphabetical within each group.
 */
export function inviteCandidates(state: ClientState, thread: Thread): string[] {
  if (state.me === null) {
    return [];
  }
  const me = state.me;
  const seenNamed = new Set<string>();
  for (const entry of state.threads) {
    for (const stitch of entry.stitches) {
      if (stitch.signature === "named" && stitch.penName !== null) {
        seenNamed.add(stitch.penName);
      }
    }
  }
  const pool = new Set<string>([...me.following, ...seenNamed]);
  pool.delete(me.penName);
  const last = thread.stitches[thread.stitches.length - 1];
  const handsByPenName = new Map<string, Set<HandId>>();
  const countByHand = new Map<HandId, number>();
  const countByPenName = new Map<string, number>();
  for (const stitch of thread.stitches) {
    countByHand.set(stitch.hand, (countByHand.get(stitch.hand) ?? 0) + 1);
    if (stitch.signature === "named" && stitch.penName !== null) {
      countByPenName.set(stitch.penName, (countByPenName.get(stitch.penName) ?? 0) + 1);
      const hands = handsByPenName.get(stitch.penName) ?? new Set<HandId>();
      hands.add(stitch.hand);
      handsByPenName.set(stitch.penName, hands);
    }
  }
  const eligible = [...pool].filter((penName) => {
    if ((countByPenName.get(penName) ?? 0) >= MAX_STITCHES_PER_HAND) {
      return false;
    }
    const hands = handsByPenName.get(penName);
    if (hands === undefined) {
      return true;
    }
    for (const hand of hands) {
      if (last !== undefined && hand === last.hand) {
        return false;
      }
      if ((countByHand.get(hand) ?? 0) >= MAX_STITCHES_PER_HAND) {
        return false;
      }
    }
    return true;
  });
  const followed = new Set(me.following);
  const followedNames = eligible.filter((penName) => followed.has(penName)).sort();
  const otherNames = eligible.filter((penName) => !followed.has(penName)).sort();
  return [...followedNames, ...otherNames];
}

/**
 * One recent line by a writer, for invite rows: the first line of their
 * newest named stitch, trimmed at a word boundary. Null when they have no
 * named stitch outside threads opened by a blocked hand.
 */
export function recentLineByWriter(state: ClientState, penName: string): string | null {
  let best: { at: number; text: string } | null = null;
  for (const thread of state.threads) {
    if (openingBlocked(thread, state.me)) continue;
    for (const stitch of thread.stitches) {
      if (!isNamedBy(stitch, penName)) continue;
      const at = Date.parse(stitch.createdAt);
      if (best === null || at >= best.at) best = { at, text: stitch.text };
    }
  }
  if (best === null) return null;
  const line = best.text.split("\n").map((part) => part.trim()).find((part) => part !== "") ?? "";
  if (line === "") return null;
  const max = 90;
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const boundary = cut.lastIndexOf(" ");
  return `${(boundary > 24 ? cut.slice(0, boundary) : cut).trimEnd()}...`;
}

/** today's seed threads (thread.seed === state.seed): open ones first (fewest stitches), then knotted */
export function seedFeed(state: ClientState): Thread[] {
  if (state.seed === "") {
    return [];
  }
  const matched = state.threads.filter(
    (thread) => thread.seed === state.seed && !openingBlocked(thread, state.me),
  );
  const open: Thread[] = [];
  const knotted: Thread[] = [];
  for (const thread of matched) {
    if (thread.knottedAt === null && !isFull(thread)) {
      open.push(thread);
    } else {
      knotted.push(thread);
    }
  }
  open.sort((a, b) => {
    if (a.stitches.length !== b.stitches.length) {
      return a.stitches.length - b.stitches.length;
    }
    if (a.id < b.id) {
      return -1;
    }
    if (a.id > b.id) {
      return 1;
    }
    return 0;
  });
  knotted.sort((a, b) => {
    const timeA = Date.parse(a.knottedAt ?? a.createdAt);
    const timeB = Date.parse(b.knottedAt ?? b.createdAt);
    if (timeA !== timeB) {
      return timeB - timeA;
    }
    if (a.id < b.id) {
      return -1;
    }
    if (a.id > b.id) {
      return 1;
    }
    return 0;
  });
  return [...open, ...knotted];
}
