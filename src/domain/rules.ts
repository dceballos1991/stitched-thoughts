// Pure product rules from docs/CONCEPT.md. No React, no I/O.
import type { ClientState, EmailPreferences, FeedCard, HandMark, LifecycleStream, LineCadence, Me, MyStats, PublicStats, SearchScope, SignupLetters, Stitch, Thread, HandId, WriterProfile } from "./types";
import { LIMITS, unitForText, type CountUnit } from "./script-limits";
import {
  MAX_CONTINUATIONS_PER_STITCH,
  MAX_STRANDS_PER_THREAD,
  childrenMap,
  defaultStrand,
  deriveStrands,
  parentIdOf,
  strandOf,
  strandPaths,
} from "./strands";

// The strand graph helpers (strands round, ST0) live in strands.ts;
// re-exported here so every domain import keeps one home.
export {
  MAX_CONTINUATIONS_PER_STITCH,
  MAX_STRANDS_PER_THREAD,
  childrenMap,
  defaultStrand,
  deriveStrands,
  descendantStitches,
  parentIdOf,
  sharedPrefixLength,
  strandDepth,
  strandOf,
  strandPaths,
} from "./strands";

// The per-script config and its pure helpers live in script-limits.ts
// (plan 04); re-exported here so every counting import has one home.
export { LIMITS, hasForbiddenControls, unitForText, type CountUnit } from "./script-limits";

export const SPOOL_WORDS = 100;
export const STITCH_MAX_WORDS = 50;
export const STITCH_MAX_GRAPHEMES = 400;
export const THREAD_MAX_STITCHES = 8;
export const THREAD_MAX_WORDS = 500;
export const KNOT_MIN_STITCHES = 3;
export const MAX_STITCHES_PER_HAND = 2;
export const TITLE_MAX_WORDS = 6;
export const FREEZES_PER_MONTH = 2;
export const THREAD_COLORS = 6;

export type StitchBlock =
  | "signed-out"
  | "knotted"
  | "twice-in-row"
  | "max-per-hand"
  | "no-words"
  // Strands round (ST0, D-52): publish-time split gates (rules §3).
  // `strand-limit` — the thread already has its 3 strands, so a new
  // sibling continuation would create a fourth. `continuation-limit`
  // — the stitch being continued already has 2 continuations. The
  // composer never predicts these (canSplitFrom hides the split door
  // instead); they surface from the publish attempt itself.
  | "strand-limit"
  | "continuation-limit";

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

/** FNV-1a hash, for stable pseudo-random ordering within a day.
 * Shared by the sim's openFeed and the server feed ordering (plan 06)
 * so both rotations agree bit-for-bit. */
export function hashSeed(text: string): number {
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

/**
 * Units left in my spool today for one counting mode: the mode's daily
 * pool minus what I have spent in that mode. Word and char pools are
 * independent, so a char-heavy day never eats the word spool.
 */
export function spoolLeftToday(me: Me | null, unit: CountUnit): number {
  if (me === null) {
    return 0;
  }
  // Both arms keep wordsUsedToday === spoolByUnit.word; the max also
  // tolerates pre-freeze states that only carry the scalar.
  const byUnit = me.spoolByUnit?.[unit] ?? 0;
  const used = unit === "word" ? Math.max(byUnit, me.wordsUsedToday ?? 0) : byUnit;
  return Math.max(0, LIMITS[unit].spool - used);
}

/** Words left today: the word-pool view of `spoolLeftToday` existing callers keep. */
export function wordsLeftToday(me: Me | null): number {
  return spoolLeftToday(me, "word");
}

/**
 * How a text counts: words and graphemes are always both computed, and
 * `units` is the count in the text's own unit — graphemes for
 * character-mode scripts (no mega-token division), words otherwise.
 */
export function countForText(text: string): {
  units: number;
  unit: CountUnit;
  graphemes: number;
  words: number;
} {
  const unit = unitForText(text);
  const graphemes = countGraphemes(text);
  const words = countWords(text);
  return { units: unit === "char" ? graphemes : words, unit, graphemes, words };
}

/** The owner's profile note caps (wave 8): 280 graphemes, 3 line breaks. */
export const PROFILE_NOTE_MAX_GRAPHEMES = 280;
export const PROFILE_NOTE_MAX_LINE_BREAKS = 3;

/**
 * Normalise a profile-note draft before it is kept: CRLF folds to LF
 * and the ends are trimmed (the writer's own case is never touched).
 * Empty reads as cleared, so every saver speaks in nulls.
 */
export function normalizeProfileNote(input: string | null | undefined): string | null {
  if (input === null || input === undefined) {
    return null;
  }
  const trimmed = input.replace(/\r\n?/g, "\n").trim();
  return trimmed === "" ? null : trimmed;
}

export type ProfileNoteProblem = "too-long" | "too-many-line-breaks";

/** Why a note cannot be kept, or null when it can. Cleared notes never fail. */
export function profileNoteProblem(
  note: string | null | undefined,
): ProfileNoteProblem | null {
  const normalized = normalizeProfileNote(note);
  if (normalized === null) {
    return null;
  }
  if (countGraphemes(normalized) > PROFILE_NOTE_MAX_GRAPHEMES) {
    return "too-long";
  }
  let breaks = 0;
  for (const ch of normalized) {
    if (ch === "\n") {
      breaks += 1;
    }
  }
  return breaks > PROFILE_NOTE_MAX_LINE_BREAKS ? "too-many-line-breaks" : null;
}

/** A title passes when it is absent/empty or within its unit's title cap. */
export function validateTitle(title: string | null | undefined): boolean {
  if (title === null || title === undefined || title === "") {
    return true;
  }
  const counted = countForText(title);
  return counted.units <= LIMITS.title[counted.unit];
}

/** Thread units in one counting mode, summed over stitches of that mode only. */
export function threadUnits(
  thread: { stitches: readonly { text: string }[] },
  unit: CountUnit,
): number {
  let total = 0;
  for (const stitch of thread.stitches) {
    const counted = countForText(stitch.text);
    if (counted.unit === unit) {
      total += counted.units;
    }
  }
  return total;
}

/**
 * How many leading whole stitches fit a feed card: cumulative units at
 * most 90 and cumulative graphemes at most 270, with the first stitch
 * always counted whole however large it is. The sim and the server
 * serialize both call this, so card slices never diverge.
 */
export function cardSliceCount(texts: readonly string[]): number {
  let count = 0;
  let usedUnits = 0;
  let usedGraphemes = 0;
  for (const text of texts) {
    const counted = countForText(text);
    const fits = usedUnits + counted.units <= 90 && usedGraphemes + counted.graphemes <= 270;
    if (!fits && count > 0) {
      break;
    }
    count += 1;
    usedUnits += counted.units;
    usedGraphemes += counted.graphemes;
    if (usedUnits >= 90 || usedGraphemes >= 270) {
      break;
    }
  }
  return count;
}

/**
 * A feed-card snippet cut from one stitch: unit-aware at 6 words for
 * word-mode text (the `openingWords` rule, ellipsis only when cut) and
 * at 18 graphemes for character-mode text.
 */
export function cardSnippet(text: string): string {
  const trimmed = text.trim();
  if (unitForText(trimmed) === "char") {
    const clusters = Array.from(graphemeSegmenter.segment(trimmed), (part) => part.segment);
    if (clusters.length <= 18) {
      return trimmed;
    }
    return `${clusters.slice(0, 18).join("")}...`;
  }
  let counted = 0;
  for (const match of trimmed.matchAll(/\S+/gu)) {
    if (!hasLetterOrDigit(match[0])) {
      continue;
    }
    counted += 1;
    if (counted === 6) {
      const end = (match.index ?? 0) + match[0].length;
      const cut = trimmed.slice(0, end);
      return countWords(trimmed) > 6 ? `${cut}...` : cut;
    }
  }
  return trimmed;
}

/** True once I have published today (local day of `nowIso`); the seal holds until local midnight. */
export function keptToday(me: Me | null, nowIso: string): boolean {
  if (me === null) {
    return false;
  }
  return me.keptDates.includes(localDate(nowIso));
}

export function threadWords(thread: { stitches: readonly { text: string }[] }): number {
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

/**
 * Whether one strand path is at its cap (strands round, ST0; rules
 * §4): 8 stitches on the path, or a counting mode's units along the
 * path at that mode's thread cap — 500 words of word-mode stitches,
 * 1500 graphemes of char-mode stitches, each mode independent with no
 * conversion between pools. A strand at its cap knots (rules §5).
 */
function pathAtCap(path: readonly Stitch[]): boolean {
  if (path.length >= THREAD_MAX_STITCHES) return true;
  const holder = { stitches: path };
  return (
    threadUnits(holder, "word") >= LIMITS.word.thread ||
    threadUnits(holder, "char") >= LIMITS.char.thread
  );
}

/**
 * Whether a thread can take no further stitch at any strand end:
 * every strand path is at its cap (strands round, ST0). On an unsplit
 * thread this is exactly the pre-strand whole-thread cap. A thread
 * with one capped strand and one open strand is not full — it stays
 * in the open feed while any strand is open (rules §5). Note a
 * capped strand knots, so a thread whose every strand is capped is
 * also knotted; `isFull` stays the pure cap question callers ask.
 */
export function isFull(thread: { stitches: readonly Stitch[] }): boolean {
  const paths = strandPaths(thread);
  return paths.length > 0 && paths.every((path) => pathAtCap(path));
}

/**
 * Whether I may continue a stitch here, and why not (strands round,
 * ST0). Without `afterStitchId` the target is the default strand's
 * end — the stitch a composer with no strand state writes to, as
 * before. With one, every rule reads along that stitch's path:
 * twice-in-row is continuing my own stitch wherever it sits (rules
 * §3), the caps are the path's caps (§4), and a knotted strand end
 * refuses while its sibling strands stay open. Splitting from a
 * stitch with a knotted continuation downstream is not refused here:
 * the new strand diverges at the target and does not extend the
 * knotted end. The split limits themselves (`strand-limit`,
 * `continuation-limit`) and `thread-moved` are publish-time verdicts
 * of the client, never predicted here. An unknown target stitch
 * reads as `knotted` — there is nothing to continue.
 */
export function canAddStitch(
  thread: Thread,
  me: Me | null,
  unit: CountUnit = "word",
  afterStitchId?: string | null,
): { ok: true } | { ok: false; reason: StitchBlock } {
  if (me === null) {
    return { ok: false, reason: "signed-out" };
  }
  if (thread.knottedAt !== null) {
    return { ok: false, reason: "knotted" };
  }
  const fallbackPath = afterStitchId === undefined || afterStitchId === null ? defaultStrand(thread) : null;
  const targetId = afterStitchId ?? fallbackPath?.[fallbackPath.length - 1]?.id ?? null;
  const target =
    targetId === null
      ? undefined
      : thread.stitches.find((stitch) => stitch.id === targetId);
  if (target === undefined) {
    return { ok: false, reason: "knotted" };
  }
  const targetIsEnd = (childrenMap(thread).get(target.id) ?? []).length === 0;
  if (targetIsEnd) {
    const strand = deriveStrands(thread).find((entry) => entry.endStitchId === target.id);
    if (strand?.knotted === true) {
      return { ok: false, reason: "knotted" };
    }
  }
  if (pathAtCap(strandOf(thread, target.id))) {
    return { ok: false, reason: "knotted" };
  }
  if (target.isMine) {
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
  if (spoolLeftToday(me, unit) === 0) {
    return { ok: false, reason: "no-words" };
  }
  return { ok: true };
}

/**
 * Whether `me` may deliberately split from `stitchId` — the quiet
 * "start a strand from here." door (rules §3; plan §4: shown only
 * then, otherwise nothing). Every condition is a publish gate the
 * door predicts: signed in; the thread still open; the stitch exists
 * and already has a continuation (below the 2-continuation cap);
 * fewer than 3 strands, so the sibling would not create a fourth;
 * the stitch is not mine (twice-in-row along the path); and I have
 * fewer than 2 stitches in the whole thread. Deliberately not
 * predicted: spool and word room, which depend on the words not yet
 * written and are the publish attempt's to refuse. That the strand
 * through the stitch later knotted downstream does not hide the
 * door: the new strand diverges here and never extends that end.
 */
export function canSplitFrom(thread: Thread, stitchId: string, me: Me | null): boolean {
  if (me === null || thread.knottedAt !== null) return false;
  const stitch = thread.stitches.find((entry) => entry.id === stitchId);
  if (stitch === undefined || stitch.isMine) return false;
  const continuations = childrenMap(thread).get(stitchId) ?? [];
  if (continuations.length === 0 || continuations.length >= MAX_CONTINUATIONS_PER_STITCH) {
    return false;
  }
  if (strandPaths(thread).length >= MAX_STRANDS_PER_THREAD) return false;
  let myStitches = 0;
  for (const entry of thread.stitches) {
    if (entry.isMine) myStitches += 1;
  }
  return myStitches < MAX_STITCHES_PER_HAND;
}

/**
 * Whether the opener may knot a strand (strands round, ST0; rules
 * §5). Without `endStitchId` the target is the default strand — the
 * strand the thread page shows — keeping the pre-strand behaviour on
 * an unsplit thread (its only strand, at 3+ stitches). With one, the
 * named strand must be a strand end, still open, and at least
 * KNOT_MIN_STITCHES long. Knotting the last open strand knots the
 * thread; knotting one strand leaves the others open.
 */
export function canKnot(thread: Thread, me: Me | null, endStitchId?: string): boolean {
  if (me === null) {
    return false;
  }
  const opening = thread.stitches[0];
  if (opening === undefined || !opening.isMine) {
    return false;
  }
  if (thread.knottedAt !== null) {
    return false;
  }
  const path =
    endStitchId === undefined ? defaultStrand(thread) : strandOf(thread, endStitchId);
  const end = path[path.length - 1];
  if (end === undefined) return false;
  if (endStitchId !== undefined && (childrenMap(thread).get(end.id) ?? []).length > 0) {
    return false;
  }
  const strand = deriveStrands(thread).find((entry) => entry.endStitchId === end.id);
  if (strand?.knotted === true) return false;
  if (path.length < KNOT_MIN_STITCHES || pathAtCap(path)) return false;
  return true;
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
/**
 * Units allowed in the next stitch of one counting mode: the mode's
 * per-stitch cap, my remaining spool in that mode, and the room left
 * on the strand the next stitch would extend — the default strand,
 * which is where a composer with no strand state writes — in that
 * mode, whichever binds, floored at 0 (strands round, ST0: caps are
 * per strand, rules §4). The default word mode keeps existing
 * callers unchanged; on an unsplit thread the room is the thread's.
 */
export function stitchWordLimit(thread: Thread, me: Me | null, unit: CountUnit = "word"): number {
  return Math.max(
    0,
    Math.min(
      LIMITS[unit].stitch,
      spoolLeftToday(me, unit),
      LIMITS[unit].thread - threadUnits({ stitches: defaultStrand(thread) }, unit),
    ),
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
  return openBucketForCount(thread.stitches.length);
}

/** The bucket thresholds on a bare stitch count (a card's visible count). */
export function openBucketForCount(count: number): OpenBucket {
  if (count <= OPEN_BUCKET_JUST_OPENED_MAX) {
    return "just-opened";
  }
  if (count >= THREAD_MAX_STITCHES - 3) {
    return "nearly-knotted";
  }
  return "moving";
}

/**
 * One feed card assembled from a thread over its per-viewer visible
 * stitches (the caller applies blocks/hidden filtering first): the
 * strand shape, the whole-thread hand count and the bucket derive
 * from that same visible set. The card shows the default strand
 * (strands round, ST0; rules §11): its bounded slice and its
 * stitch/word/char counts are that path's, so "+ N more" reads
 * within the strand shown, while `handCount` stays the whole visible
 * thread's (hands are per thread, rules §6) and colour ranks are
 * first-appearance over the full visible thread (0–5), never raw
 * hand ids. The bucket keeps its whole-visible-count thresholds:
 * it is internal ordering plumbing, never shown. No keep count and
 * no rank ever appear on a card. On an unsplit thread the default
 * strand is the thread and every value is as before.
 */
export function feedCardForThread(thread: Thread, visible: readonly Stitch[]): FeedCard {
  const hands = new Set<HandId>();
  const colorByHand = new Map<HandId, number>();
  for (const stitch of visible) {
    hands.add(stitch.hand);
    if (!colorByHand.has(stitch.hand)) {
      colorByHand.set(stitch.hand, colorByHand.size % THREAD_COLORS);
    }
  }
  const visibleThread = { stitches: visible };
  const strands = deriveStrands({ stitches: visible, knottedAt: thread.knottedAt, strands: thread.strands });
  const shownPath = defaultStrand(visibleThread);
  let wordCount = 0;
  let charCount = 0;
  for (const stitch of shownPath) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") {
      wordCount += counted.units;
    } else {
      charCount += counted.units;
    }
  }
  const sliceCount = cardSliceCount(shownPath.map((stitch) => stitch.text));
  const indexInVisible = new Map(visible.map((stitch, index) => [stitch.id, index]));
  const first = shownPath[0];
  const shownEnd = shownPath[shownPath.length - 1];
  const last = visible[visible.length - 1];
  return {
    id: thread.id,
    form: thread.form,
    title: thread.title,
    lang: thread.lang,
    seed: thread.seed,
    tags: [...thread.tags],
    dailyLineId: thread.dailyLineId ?? null,
    dailyLineHead: thread.dailyLineHead ?? null,
    strands,
    strandCount: strands.length,
    defaultStrandEndId: shownEnd?.id ?? null,
    stitchCount: shownPath.length,
    wordCount,
    charCount,
    handCount: hands.size,
    knottedAt: thread.knottedAt,
    lastStitchAt: last?.createdAt ?? thread.createdAt,
    lastSnippet: shownEnd === undefined ? null : cardSnippet(shownEnd.text),
    openingSnippet: first === undefined ? null : cardSnippet(first.text),
    bucket: openBucketForCount(visible.length),
    visibleStitches: shownPath.slice(0, sliceCount).map((stitch) => ({
      id: stitch.id,
      parentStitchId: parentIdOf(visible, indexInVisible.get(stitch.id) ?? -1),
      text: stitch.text,
      signature: stitch.signature,
      penName: stitch.penName,
      isMine: stitch.isMine,
      handMarkId: stitch.signature === "anonymous" ? null : (stitch.handMark?.id ?? null),
      colorSeq: colorByHand.get(stitch.hand) ?? 0,
    })),
  };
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
 * day's rotation secret and the thread id, so the feed is stable for a
 * whole day of reading (same day, same secret, same data: same order,
 * whenever it is recomputed) and turns over at local midnight; a newly arrived thread
 * slots in by hash without disturbing the order of the rest of its bucket.
 * Ageing-promoted threads head their bucket's queue, so each one reaches
 * a slot in the first rotations of the day. Exhausted buckets are simply
 * passed over. No counts or bucket labels reach the reader.
 */
export function openFeed(state: ClientState): Thread[] {
  const seedDate = localDate(state.now);
  // Privacy F20: keyed by the day's rotation secret, never by the
  // reader's account id or pen name, so a feed order cannot be
  // dictionary-matched back to a reader. A backend keeps the secret
  // server-side and returns ordered ids (docs/PRIVACY.md).
  const rotationKey = state.feedRotationKey ?? "";
  // Reading is always free: list every open, not-full thread regardless of
  // canAddStitch. Only a blocked opening hand (or a language outside the
  // reader's list) removes a thread.
  const eligible = state.threads.filter(
    (thread) =>
      thread.knottedAt === null &&
      !isFull(thread) &&
      !openingBlocked(thread, state.me) &&
      inReaderLanguages(thread, state.readLanguages),
  );
  const hashes = new Map<string, number>();
  for (const thread of eligible) {
    hashes.set(thread.id, hashSeed(`${seedDate}:${rotationKey}:${thread.id}`));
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
    (thread) =>
      thread.knottedAt !== null &&
      !openingBlocked(thread, state.me) &&
      inReaderLanguages(thread, state.readLanguages),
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
      inReaderLanguages(thread, state.readLanguages) &&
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

/**
 * null if the pen name has no named stitches and isn't me.
 * `publicStats` is this one writer's frozen numbers, fetched per
 * profile by the caller (privacy F7) — never read from a bulk map in
 * state, and null when the caller fetched none.
 */
export function writerProfile(
  state: ClientState,
  penName: string,
  publicStats: PublicStats | null = null,
  profileNote: string | null = null,
): WriterProfile | null {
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
    // Profile threads are feed cards over the reader-visible set
    // (plan 04): whole threads ship only on the thread page.
    threads: matched.map((entry) =>
      feedCardForThread(entry.thread, visibleStitches(entry.thread, state.me)),
    ),
    namedStitchCount,
    handMark: currentHandMark(state, isMe, newestNamed),
    // The writer's own note (wave 8): mine rides my account; another
    // writer's note is supplied by the caller's store (the sim's map,
    // the server's row), never guessed from thread text.
    profileNote: isMe ? (state.me?.profileNote ?? null) : profileNote,
    // The per-profile daily snapshot supplied by the caller (F7). Never
    // live counts: same-day named work stays out of the public numbers
    // until the snapshot boundary, so timing cannot reveal anonymous
    // authorship.
    publicStats,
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

// --- tags (round 3, decision 2) ---

/** The most tags a thread may carry. The opener sets them; nobody changes them afterwards. */
export const TAG_MAX = 3;
/** A tag is 1–24 characters. */
export const TAG_MAX_LENGTH = 24;

const TAG_PATTERN = /^[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+)*$/u;

/**
 * Normalise one raw tag, or null when nothing usable remains: NFC,
 * trimmed, lowercased, one leading `#` removed, runs of spaces or hyphens
 * collapsed to a single separator, and only letters, numbers, single
 * spaces and single hyphens left (1–24 characters).
 */
export function normalizeTag(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let tag = raw.normalize("NFC").trim().toLowerCase();
  if (tag.startsWith("#")) tag = tag.slice(1).trim();
  tag = tag
    .replace(/\s+/gu, " ")
    .replace(/-{2,}/g, "-")
    .replace(/^[ -]+|[ -]+$/g, "");
  if (tag === "" || Array.from(tag).length > TAG_MAX_LENGTH) return null;
  return TAG_PATTERN.test(tag) ? tag : null;
}

export type TagsProblem = "too-many" | "invalid-tag" | "duplicate";

/**
 * Strict check for already-normalised tags: at most TAG_MAX, each one
 * exactly its own normalisation, and no repeats.
 */
export function validateTags(
  tags: readonly string[],
): { ok: true } | { ok: false; reason: TagsProblem } {
  if (tags.length > TAG_MAX) return { ok: false, reason: "too-many" };
  const seen = new Set<string>();
  for (const tag of tags) {
    if (typeof tag !== "string" || normalizeTag(tag) !== tag) {
      return { ok: false, reason: "invalid-tag" };
    }
    if (seen.has(tag)) return { ok: false, reason: "duplicate" };
    seen.add(tag);
  }
  return { ok: true };
}

// --- language (round 3, decision 3) ---

/** The BCP-47 primary subtag of a code ("en-US" -> "en"), lowercased; "" for empty input. */
export function primaryLanguageSubtag(code: string): string {
  if (typeof code !== "string") return "";
  const primary = code.trim().toLowerCase().split(/[-_]/u)[0] ?? "";
  return /^[a-z]{2,8}$/.test(primary) ? primary : "";
}

/** Normalise a reader's language list: primary subtags, de-duplicated, order kept. */
export function normalizeReadLanguages(langs: readonly string[]): string[] {
  const out: string[] = [];
  for (const lang of langs ?? []) {
    const primary = primaryLanguageSubtag(lang);
    if (primary !== "" && !out.includes(primary)) out.push(primary);
  }
  return out;
}

/**
 * The common languages a reader can pick from, by BCP-47 primary subtag
 * (code#10): one shared list for the /me control and the composer's
 * language picker, union of both earlier lists so nothing either surface
 * offered is lost.
 */
export const COMMON_LANGUAGES: readonly string[] = [
  "en",
  "es",
  "fr",
  "pt",
  "de",
  "it",
  "nl",
  "ca",
  "zh",
  "ja",
  "ko",
  "ru",
  "el",
  "ar",
  "he",
  "hi",
  "th",
  "pl",
  "tr",
  "uk",
  "vi",
  "id",
  "sv",
  "cs",
];

/**
 * The browser's languages as primary subtags: a fresh reader's default
 * list (decision 3) and the /me preselection while "all languages" holds.
 * Pass a navigator-like object to read from somewhere else; with none,
 * the global navigator answers. Empty only when the browser offers none.
 */
export function browserReadLanguages(
  nav?: { languages?: readonly string[] | null; language?: string | null } | null,
): string[] {
  try {
    const source = nav ?? globalThis.navigator;
    const list =
      source?.languages && source.languages.length > 0
        ? source.languages
        : source?.language
          ? [source.language]
          : [];
    return normalizeReadLanguages(list);
  } catch {
    return [];
  }
}

/**
 * A thread shows in a reader's feeds when their list is empty (all) or
 * holds the thread's language. An undetermined language ("und", or "")
 * shows for every reader (code#4): it is no evidence of a mismatch, and
 * hiding it would strand short openings ("harbour", a name, two kana)
 * where the opener alone can see them on /me.
 */
export function inReaderLanguages(thread: Thread, langs: readonly string[]): boolean {
  if (langs === undefined || langs === null || langs.length === 0) return true;
  const wanted = new Set(normalizeReadLanguages(langs));
  if (wanted.size === 0) return true;
  const primary = primaryLanguageSubtag(thread.lang);
  if (primary === "" || primary === "und") return true;
  return wanted.has(primary);
}

const SCRIPT_RES = {
  han: /\p{Script=Han}/u,
  kana: /[\p{Script=Hiragana}\p{Script=Katakana}]/u,
  hangul: /\p{Script=Hangul}/u,
  cyrillic: /\p{Script=Cyrillic}/u,
  greek: /\p{Script=Greek}/u,
  arabic: /\p{Script=Arabic}/u,
  hebrew: /\p{Script=Hebrew}/u,
  devanagari: /\p{Script=Devanagari}/u,
  thai: /\p{Script=Thai}/u,
  latin: /\p{Script=Latin}/u,
} as const;

// Function-word lists for the Latin-script languages detection can tell apart
// on a short stitch. Accented forms are listed as written; matching is on
// lowercased NFC tokens, exact and accent-folded both counting (code#9),
// so accented writing keeps its distinctions and unaccented writing
// ("ja nao") still meets the lists.
const STOPWORDS: Record<string, readonly string[]> = {
  en: [
    "the", "a", "an", "and", "or", "but", "if", "then", "when", "where", "which",
    "who", "what", "this", "that", "these", "those", "i", "you", "he", "she", "it",
    "we", "they", "me", "him", "her", "us", "them", "my", "your", "his", "its",
    "our", "their", "am", "is", "are", "was", "were", "be", "been", "have", "has",
    "had", "do", "does", "did", "will", "would", "should", "can", "could", "may",
    "must", "of", "at", "by", "for", "with", "about", "into", "through", "before",
    "after", "to", "from", "up", "down", "in", "out", "on", "off", "over", "under",
    "here", "there", "all", "any", "both", "each", "few", "more", "most", "other",
    "some", "such", "no", "nor", "not", "only", "own", "same", "so", "than", "too",
    "very", "just", "because", "as", "until", "while", "although", "since", "one",
  ],
  es: [
    "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "a", "al",
    "en", "y", "o", "que", "es", "son", "era", "eran", "se", "no", "sí", "por",
    "para", "con", "sin", "sobre", "entre", "hasta", "desde", "donde", "cuando",
    "como", "más", "pero", "sus", "su", "le", "les", "ya", "este", "esta", "estos",
    "estas", "ese", "esa", "porque", "también", "muy", "mucho", "poco", "todo",
    "toda", "otro", "otra", "mismo", "mi", "tu", "nuestro", "vuestro", "yo", "tú",
    "él", "ella", "nosotros", "vosotros", "ellos", "ellas", "me", "te", "nos",
    "lo", "ser", "estar", "haber", "tener", "hacer", "poder", "decir", "ir",
    "ver", "dar", "saber", "querer", "llegar", "pasar", "deber", "poner",
  ],
  fr: [
    "le", "la", "les", "un", "une", "des", "de", "du", "au", "aux", "et", "ou",
    "mais", "que", "qui", "quoi", "dont", "où", "quand", "comment", "pourquoi",
    "est", "sont", "était", "étaient", "se", "ne", "pas", "plus", "très", "aussi",
    "déjà", "encore", "toujours", "souvent", "ici", "là", "dans", "sur", "sous",
    "entre", "chez", "vers", "depuis", "pendant", "avant", "après", "avec",
    "sans", "pour", "par", "comme", "ce", "cet", "cette", "ces", "mon", "ton",
    "son", "notre", "votre", "leur", "je", "tu", "il", "elle", "nous", "vous",
    "ils", "elles", "me", "te", "lui", "en", "y", "être", "avoir", "faire",
    "pouvoir", "dire", "aller", "voir", "savoir", "vouloir", "venir", "penser",
  ],
  pt: [
    "o", "a", "os", "as", "um", "uma", "uns", "umas", "de", "do", "da", "dos",
    "das", "em", "no", "na", "nos", "nas", "ao", "aos", "e", "ou", "mas", "que",
    "quem", "onde", "quando", "como", "porque", "é", "são", "era", "eram", "se",
    "não", "já", "muito", "mais", "também", "ainda", "sempre", "aqui", "ali",
    "sobre", "entre", "até", "desde", "antes", "depois", "durante", "com", "sem",
    "para", "por", "este", "esta", "estes", "estas", "esse", "essa", "aquele",
    "aquela", "meu", "teu", "seu", "nosso", "vosso", "eu", "tu", "ele", "ela",
    "nós", "vós", "eles", "elas", "me", "te", "lhe", "nos", "ser", "estar",
    "ter", "fazer", "poder", "dizer", "ir", "ver", "saber", "querer", "vir",
  ],
  de: [
    "der", "die", "das", "dem", "den", "des", "ein", "eine", "einen", "einem",
    "einer", "eines", "und", "oder", "aber", "wenn", "als", "wie", "wo", "wer",
    "was", "warum", "ist", "sind", "war", "waren", "sich", "nicht", "kein",
    "keine", "auch", "schon", "noch", "immer", "hier", "dort", "in", "im", "am",
    "ins", "vom", "zum", "zur", "beim", "auf", "unter", "zwischen", "über",
    "nach", "vor", "bis", "seit", "mit", "ohne", "für", "gegen", "durch", "um",
    "an", "aus", "bei", "von", "zu", "dieser", "diese", "dieses", "mein",
    "dein", "sein", "ihr", "unser", "euer", "ich", "du", "er", "sie", "es",
    "wir", "mich", "dich", "uns", "euch", "mir", "dir", "ihm", "ihnen",
    "haben", "hat", "hatte", "werden", "wird", "wurde", "können", "müssen",
    "wollen", "sollen", "machen", "sagen", "gehen", "sehen", "wissen",
    "kommen", "denken", "finden", "geben", "nehmen",
  ],
  it: [
    "il", "lo", "la", "i", "gli", "le", "un", "uno", "una", "di", "del", "dello",
    "della", "dei", "degli", "delle", "a", "al", "allo", "alla", "ai", "agli",
    "alle", "in", "nel", "nello", "nella", "nei", "negli", "nelle", "e", "o",
    "ma", "che", "chi", "dove", "quando", "come", "perché", "è", "sono", "era",
    "erano", "si", "non", "già", "molto", "più", "anche", "ancora", "sempre",
    "qui", "lì", "sopra", "sotto", "tra", "fra", "fino", "da", "prima", "dopo",
    "durante", "con", "senza", "per", "questo", "questa", "questi", "queste",
    "quello", "quella", "mio", "tuo", "suo", "nostro", "vostro", "loro", "io",
    "tu", "lui", "lei", "noi", "voi", "mi", "ti", "ci", "vi", "essere", "avere",
    "fare", "potere", "dire", "andare", "vedere", "sapere", "volere", "venire",
  ],
  nl: [
    "de", "het", "een", "van", "en", "of", "maar", "als", "wanneer", "waar",
    "wie", "wat", "waarom", "is", "zijn", "was", "waren", "zich", "niet",
    "geen", "ook", "al", "nog", "altijd", "hier", "daar", "in", "op", "aan",
    "bij", "met", "zonder", "voor", "tegen", "door", "over", "onder",
    "tussen", "tot", "sinds", "voordat", "nadat", "tijdens", "dit", "deze",
    "die", "dat", "mijn", "jouw", "zijn", "haar", "ons", "jullie", "hun",
    "ik", "jij", "hij", "zij", "het", "wij", "mij", "jou", "hem", "hen",
    "hebben", "heeft", "had", "worden", "wordt", "werd", "kunnen", "moeten",
    "willen", "zullen", "mogen", "maken", "zeggen", "gaan", "zien", "weten",
    "komen", "denken", "vinden", "geven", "nemen",
  ],
  ca: [
    "el", "la", "els", "les", "un", "una", "uns", "unes", "de", "del", "dels",
    "a", "al", "als", "en", "i", "o", "però", "que", "qui", "on", "quan",
    "com", "perquè", "és", "són", "era", "eren", "es", "se", "no", "ja",
    "molt", "més", "també", "encara", "sempre", "aquí", "allà", "sobre",
    "entre", "fins", "des", "abans", "després", "durant", "amb", "sense",
    "per", "aquest", "aquesta", "aquests", "aquestes", "aquell", "aquella",
    "meu", "teu", "seu", "nostre", "vostre", "jo", "tu", "ell", "ella",
    "nosaltres", "vosaltres", "ells", "elles", "em", "et", "ens", "us",
    "ser", "estar", "tenir", "fer", "poder", "dir", "anar", "veure",
    "saber", "voler", "venir", "pensar", "trobar", "donar",
  ],
};

// word -> languages whose list holds it (a shared word scores for every one)
const STOPWORD_LANGS = new Map<string, string[]>();
for (const [lang, words] of Object.entries(STOPWORDS)) {
  for (const word of new Set(words)) {
    const list = STOPWORD_LANGS.get(word);
    if (list) list.push(lang);
    else STOPWORD_LANGS.set(word, [lang]);
  }
}

/** Lowercase with accents stripped ("más" -> "mas"), for matching unaccented text. */
function foldAccents(word: string): string {
  let folded = "";
  for (const ch of word.toLowerCase().normalize("NFD")) {
    if (/\p{M}/u.test(ch)) continue;
    folded += ch === "ß" ? "ss" : ch;
  }
  return folded;
}

/**
 * Folded stopword -> languages (code#9): unaccented writing ("ja nao sei"
 * for "já não sei") meets the same lists with the accents removed, so a
 * token scores for the union of its exact and folded readings.
 */
const FOLDED_STOPWORD_LANGS = new Map<string, string[]>();
for (const [lang, words] of Object.entries(STOPWORDS)) {
  for (const word of new Set(words)) {
    const folded = foldAccents(word);
    const list = FOLDED_STOPWORD_LANGS.get(folded);
    if (list) {
      if (!list.includes(lang)) list.push(lang);
    } else {
      FOLDED_STOPWORD_LANGS.set(folded, [lang]);
    }
  }
}

// Deterministic tie-break when two languages score alike on a short stitch.
const STOPWORD_PRIORITY = ["en", "de", "fr", "es", "pt", "it", "ca", "nl"] as const;

function countChar(text: string, ch: string): number {
  let count = 0;
  for (const c of text) if (c === ch) count += 1;
  return count;
}

// Cyrillic serves more than Russian (code#9): Ukrainian carries letters
// Russian never uses (і ї є ґ) and spells its common words differently
// (що, це, як, ми, він), while Russian keeps ы э ъ ё and its own words
// (что, это, как, мы, он). Letter cues weigh double; a tie stays Russian,
// the plan's default for the script.
const UKRAINIAN_LETTERS = new Set([..."іїєґІЇЄҐ"]);
const RUSSIAN_LETTERS = new Set([..."ыэъёЫЭЪЁ"]);
const UKRAINIAN_WORDS = new Set(
  "і та що це але або ані отже тому вже ще ні також якщо щоб його її їх ми ви він вона вони як де чи бути".split(" "),
);
const RUSSIAN_WORDS = new Set(
  "что это но или нет как когда где вот ещё еще он она они мы вы быть".split(" "),
);

function cyrillicLanguage(text: string): "ru" | "uk" {
  let uk = 0;
  let ru = 0;
  for (const ch of text) {
    if (UKRAINIAN_LETTERS.has(ch)) uk += 2;
    else if (RUSSIAN_LETTERS.has(ch)) ru += 2;
  }
  for (const match of text.normalize("NFC").toLowerCase().matchAll(/[\p{L}]+/gu)) {
    if (UKRAINIAN_WORDS.has(match[0])) uk += 1;
    else if (RUSSIAN_WORDS.has(match[0])) ru += 1;
  }
  return uk > ru ? "uk" : "ru";
}

// The Arabic script serves Arabic, Persian and Urdu (code#9). Persian and
// Urdu share letters Arabic never uses (گ چ پ ژ); Urdu adds ٹ ڈ ڑ ے and
// its own spellings (ہے، میں، نہیں); the yeh and kaf forms split the
// rest (Arabic ي ك against Persian ی ک). Stopwords are the distinctive
// ones only, matched with ي/ك folded onto ی/ک so spelling variants meet.
// A tie stays Arabic, the plan's default for the script.
const PERSIAN_ONLY_LETTERS = "گچپژ";
const URDU_ONLY_LETTERS = "ٹڈڑےںھ";
/** Fold Arabic yeh/kaf spellings onto the Persian ones, for stopword matching. */
function canonArabicWord(word: string): string {
  return word.replace(/ي/gu, "ی").replace(/ك/gu, "ک");
}

const arabicWordSet = (words: string): ReadonlySet<string> =>
  new Set(words.split(" ").map(canonArabicWord));

const ARABIC_SCRIPT_WORDS: Record<"ar" | "fa" | "ur", ReadonlySet<string>> = {
  ar: arabicWordSet(
    "في من إلى على أن إن لا هو هي كان كانت هذا هذه مع عن بعد قبل عند بين غير كل جدا أيضا لم لن قد التي الذي أو لكن بل ثم لدى",
  ),
  fa: arabicWordSet(
    "در به از که را با است بود این آن برای اما اگر چون تا شد شده می نمی نیست هست اینجا آنجا",
  ),
  ur: arabicWordSet(
    "میں ہے ہیں کا کی کے کو سے اور بھی نہیں یہ وہ تھا تھی اپنا اپنی اسے انہیں کے لیے",
  ),
};

function arabicScriptLanguage(text: string): "ar" | "fa" | "ur" {
  const scores: Record<"ar" | "fa" | "ur", number> = { ar: 0, fa: 0, ur: 0 };
  for (const ch of text) {
    if (PERSIAN_ONLY_LETTERS.includes(ch)) scores.fa += 2;
    if (URDU_ONLY_LETTERS.includes(ch)) scores.ur += 2;
    if (ch === "ی") scores.fa += 1;
    else if (ch === "ي") scores.ar += 1;
    if (ch === "ک") scores.fa += 1;
    else if (ch === "ك") scores.ar += 1;
  }
  for (const match of text.normalize("NFC").matchAll(/[\p{L}]+/gu)) {
    const word = canonArabicWord(match[0]);
    if (ARABIC_SCRIPT_WORDS.ar.has(word)) scores.ar += 1;
    else if (ARABIC_SCRIPT_WORDS.fa.has(word)) scores.fa += 1;
    else if (ARABIC_SCRIPT_WORDS.ur.has(word)) scores.ur += 1;
  }
  let best: "ar" | "fa" | "ur" = "ar";
  if (scores.fa > scores[best]) best = "fa";
  if (scores.ur > scores[best]) best = "ur";
  return best;
}

/**
 * Detect a stitch's language as a BCP-47 primary subtag. Script first
 * (Han, Kana, Hangul, Cyrillic, Greek, Arabic, Hebrew, Devanagari, Thai):
 * a non-Latin script decides the answer when it holds at least half the
 * letters, so a quoted phrase in another script does not flip a stitch
 * written mostly in Latin letters; text in one script alone decides on
 * as little as a letter or two (code#9). Scripts several languages share
 * are split by their own cues: Kana anywhere means Japanese and Hangul
 * Korean, Han alone Chinese; Cyrillic is told apart as Russian or
 * Ukrainian by letter inventory and distinctive words, and the Arabic
 * script as Arabic, Persian or Urdu the same way. Otherwise stopword
 * scores for en, es, fr, pt, de, it, nl, ca decide — exact and
 * accent-folded readings both count, so unaccented writing ("ja nao
 * sei") still lands — with a small nudge from characteristic letters
 * (ñ, ã/õ, ß/ä/ö/ü). A tie at low evidence (at most two points) returns
 * "und" rather than guessing English; undetermined threads show for
 * every reader (inReaderLanguages), so nothing is hidden by that.
 */
export function detectLanguage(text: string): string {
  if (typeof text !== "string" || text.trim() === "") return "und";
  const counts = {
    han: 0, kana: 0, hangul: 0, cyrillic: 0, greek: 0, arabic: 0, hebrew: 0,
    devanagari: 0, thai: 0, latin: 0,
  };
  for (const ch of text) {
    if (SCRIPT_RES.kana.test(ch)) counts.kana += 1;
    else if (SCRIPT_RES.han.test(ch)) counts.han += 1;
    else if (SCRIPT_RES.hangul.test(ch)) counts.hangul += 1;
    else if (SCRIPT_RES.cyrillic.test(ch)) counts.cyrillic += 1;
    else if (SCRIPT_RES.greek.test(ch)) counts.greek += 1;
    else if (SCRIPT_RES.arabic.test(ch)) counts.arabic += 1;
    else if (SCRIPT_RES.hebrew.test(ch)) counts.hebrew += 1;
    else if (SCRIPT_RES.devanagari.test(ch)) counts.devanagari += 1;
    else if (SCRIPT_RES.thai.test(ch)) counts.thai += 1;
    else if (SCRIPT_RES.latin.test(ch)) counts.latin += 1;
  }
  // Kana anywhere makes the Han letters Japanese; Han alone is Chinese.
  // Cyrillic and the Arabic script are split between their languages by
  // letter inventory and distinctive words before they compete (code#9).
  const jaScore = counts.kana + (counts.kana > 0 ? counts.han : 0);
  const scriptScores: readonly (readonly [string, number])[] = [
    ["ja", jaScore],
    ["ko", counts.hangul],
    ["zh", counts.kana > 0 ? 0 : counts.han],
    [counts.cyrillic > 0 ? cyrillicLanguage(text) : "ru", counts.cyrillic],
    ["el", counts.greek],
    [counts.arabic > 0 ? arabicScriptLanguage(text) : "ar", counts.arabic],
    ["he", counts.hebrew],
    ["hi", counts.devanagari],
    ["th", counts.thai],
  ];
  const scriptTotal =
    counts.kana + counts.han + counts.hangul + counts.cyrillic + counts.greek +
    counts.arabic + counts.hebrew + counts.devanagari + counts.thai;
  let bestScriptLang = "und";
  let bestScript = 0;
  for (const [lang, score] of scriptScores) {
    if (score > bestScript) {
      bestScript = score;
      bestScriptLang = lang;
    }
  }
  const letterTotal = scriptTotal + counts.latin;
  if (
    letterTotal > 0 &&
    ((bestScript >= 3 && bestScript * 2 >= letterTotal) ||
      // One script alone decides even when short ("あい", "港"): the pure
      // script is the evidence, and a quoted phrase inside mostly Latin
      // text still needs the three-letter, half-the-letters bar above.
      (bestScript >= 1 && bestScript === letterTotal))
  ) {
    return bestScriptLang;
  }
  if (counts.latin === 0) return "und";
  const scores = new Map<string, number>();
  const bump = (lang: string, by: number): void => {
    scores.set(lang, (scores.get(lang) ?? 0) + by);
  };
  const lowered = text.normalize("NFC").toLowerCase();
  for (const match of lowered.matchAll(/[\p{L}\p{N}]+/gu)) {
    // Exact and accent-folded readings both score, once per language per
    // token: accented tokens keep their precision, unaccented ones still
    // meet the lists ("nao" meets Portuguese "não").
    const langs = new Set<string>([
      ...(STOPWORD_LANGS.get(match[0]) ?? []),
      ...(FOLDED_STOPWORD_LANGS.get(foldAccents(match[0])) ?? []),
    ]);
    for (const lang of langs) bump(lang, 1);
  }
  bump("es", countChar(text, "ñ") + countChar(text, "Ñ"));
  bump("pt", countChar(text, "ã") + countChar(text, "õ") + countChar(text, "Ã") + countChar(text, "Õ"));
  bump("de", 2 * countChar(text, "ß"));
  bump(
    "de",
    countChar(text, "ä") + countChar(text, "ö") + countChar(text, "ü") +
      countChar(text, "Ä") + countChar(text, "Ö") + countChar(text, "Ü"),
  );
  let bestScore = 0;
  for (const lang of STOPWORD_PRIORITY) {
    const score = scores.get(lang) ?? 0;
    if (score > bestScore) bestScore = score;
  }
  if (bestScore === 0) return "und";
  const tied = STOPWORD_PRIORITY.filter((lang) => (scores.get(lang) ?? 0) === bestScore);
  // Tied at low evidence, guessing English only mislabels the thread:
  // short shared-token openings ("a casa") read "und" until more words
  // settle them, and undetermined threads show for every reader.
  if (tied.length > 1 && bestScore <= 2) return "und";
  return tied[0] ?? "und";
}

/** The reader-facing name of a language code ("es" -> "Spanish"); the code itself when unknown. */
export function languageName(code: string): string {
  const primary = primaryLanguageSubtag(code);
  if (primary === "") return code;
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(primary);
    // An unknown primary comes back unchanged; keep the caller's code then.
    return name === undefined || name === primary ? code : name;
  } catch {
    return code;
  }
}

// --- quiet counts (round 3, decisions 6 and 7) ---

/**
 * One writer's public numbers, named work only: threads holding at least
 * one named stitch by this pen name, and the keeps of those threads by
 * everyone else (`keepsBy` maps thread id to the pen names who kept it).
 * Anonymous stitches never count, whatever they carry. Pure: the client
 * freezes the result into the daily snapshot; this never runs live in
 * the reader.
 */
export function publicStats(
  threads: readonly Thread[],
  penName: string,
  keepsBy: Readonly<Record<string, readonly string[]>>,
  asOf: string,
): PublicStats {
  let threadsStitched = 0;
  let keptCount = 0;
  for (const thread of threads) {
    const named = thread.stitches.some(
      (stitch) => stitch.signature === "named" && stitch.penName === penName,
    );
    if (!named) continue;
    threadsStitched += 1;
    for (const keeper of keepsBy[thread.id] ?? []) {
      if (keeper !== penName) keptCount += 1;
    }
  }
  return { threadsStitched, keptCount, asOf };
}

/**
 * My own counts, live, anonymous work included. `keptCount` counts keeps
 * by others over every thread I have stitched in, named or anonymous;
 * it needs `keepsBy` (the client supplies everyone's keeps) and is 0
 * without it, since a bare snapshot knows only my own keeps.
 */
export function myStats(
  state: ClientState,
  keepsBy: Readonly<Record<string, readonly string[]>> = {},
): MyStats {
  const me = state.me;
  if (me === null) {
    // Signed out there is no recent-auth identity at all: the
    // anonymous count is null (never a fabricated 0) in both arms.
    return { threadsStitched: 0, keptCount: 0, anonymousStitches: null, namedStitches: 0 };
  }
  let threadsStitched = 0;
  let keptCount = 0;
  let anonymousStitches = 0;
  let namedStitches = 0;
  for (const thread of state.threads) {
    let mine = false;
    for (const stitch of thread.stitches) {
      if (!stitch.isMine) continue;
      mine = true;
      if (stitch.signature === "named") namedStitches += 1;
      else anonymousStitches += 1;
    }
    if (!mine) continue;
    threadsStitched += 1;
    for (const keeper of keepsBy[thread.id] ?? []) {
      if (keeper !== me.penName) keptCount += 1;
    }
  }
  return { threadsStitched, keptCount, anonymousStitches, namedStitches };
}

// --- daily line (daily line round, WP0) ---

/**
 * The most cards the reveal wall ever shows for one line (ruling T3).
 * The sample is shuffled with a stable per-viewer-per-day order, so
 * reopening the sheet never reshuffles it.
 */
export const DAILY_WALL_MAX = 6;

/**
 * The language shard a reader's daily line comes from (plan rule 6): the
 * first language they read, else the browser's first language, else
 * English. Reduced to its primary subtag; "en" when nothing usable is
 * offered. Which table a shard reads (every shard without its own table
 * falls back to English, ruling T4) is the line table's business, not
 * the reader's.
 */
export function dailyLineShard(
  langs: readonly string[],
  browserLangs?: readonly string[],
): string {
  for (const list of [langs, browserLangs]) {
    if (list === undefined || list === null) continue;
    for (const lang of list) {
      const primary = primaryLanguageSubtag(lang);
      if (primary !== "") return primary;
    }
  }
  return "en";
}

/**
 * Which line of a shard table is today's (plan rule 1): one line per
 * local spool day per shard, the same for every reader of the shard.
 * The table is walked in a per-shard permutation (hash of shard and
 * index) starting at a per-shard offset (hash of shard), advancing one
 * step per local day — so with a table of 28 or more lines no line can
 * repeat within fourteen days, on any run of days, for any shard.
 * An unparsable date falls back to a plain hash of the raw string.
 */
export function dailyLineIndex(date: string, shard: string, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const n = Math.floor(count);
  const table = primaryLanguageSubtag(shard) || "en";
  const dayNumber = (value: string): number | null => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
  };
  const days = dayNumber(typeof date === "string" ? date : "");
  if (days === null) {
    return hashSeed(`${typeof date === "string" ? date : ""}:${table}`) % n;
  }
  const permutation = Array.from({ length: n }, (_, index) => index).sort(
    (a, b) =>
      hashSeed(`${table}:${a}`) - hashSeed(`${table}:${b}`) || a - b,
  );
  const offset = hashSeed(`offset:${table}`) % n;
  const step = (((days + offset) % n) + n) % n;
  return permutation[step] ?? 0;
}

/**
 * Three doors (plan rule 5): one standing thread per stretch of a
 * thread's life — just opened, moving, nearly knotted, in the Open
 * feed's rotation order — offered to every reader of the shard that
 * day. Eligible threads are open, not full, in the reader's languages,
 * not opened by a blocked hand, and not ending with the reader's own
 * stitch. Within a stretch the longest-waiting thread (its last stitch
 * is oldest) goes first, ties broken by a hash of the local date, the
 * shard, and the thread id, so the same date and shard always pick the
 * same threads in the same order. A stretch with no eligible thread is
 * passed over, so fewer than three doors may come back; stitching a
 * door ends it with the reader's stitch and so drops it from the next
 * pick, and `excludeThreadIds` lets the caller refill a used slot with
 * the next waiting thread explicitly. No counts, names, or reasons for
 * a door's place ever reach the reader (ruling T2).
 */
export function dailyDoors(
  state: ClientState,
  excludeThreadIds: readonly string[] = [],
): Thread[] {
  const excluded = new Set(excludeThreadIds);
  const date = localDate(state.now);
  const shard = dailyLineShard(state.readLanguages);
  const lastStitchAt = (thread: Thread): number => {
    const last = thread.stitches[thread.stitches.length - 1];
    if (last === undefined) return Number.POSITIVE_INFINITY;
    const at = Date.parse(last.createdAt);
    return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
  };
  const eligible = state.threads.filter((thread) => {
    if (thread.knottedAt !== null || isFull(thread)) return false;
    if (openingBlocked(thread, state.me)) return false;
    if (!inReaderLanguages(thread, state.readLanguages)) return false;
    if (excluded.has(thread.id)) return false;
    const last = thread.stitches[thread.stitches.length - 1];
    return last !== undefined && !last.isMine;
  });
  const byWaiting = (a: Thread, b: Thread): number => {
    const waitA = lastStitchAt(a);
    const waitB = lastStitchAt(b);
    if (waitA !== waitB) return waitA - waitB;
    const hashA = hashSeed(`${date}:${shard}:${a.id}`);
    const hashB = hashSeed(`${date}:${shard}:${b.id}`);
    if (hashA !== hashB) return hashA - hashB;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };
  const doors: Thread[] = [];
  for (const bucket of OPEN_BUCKET_ROTATION) {
    const pick = eligible
      .filter((thread) => openBucket(thread) === bucket)
      .sort(byWaiting)[0];
    if (pick !== undefined) doors.push(pick);
  }
  return doors;
}

/**
 * Whether a stitch places today's seed (plan data section): a whole-word
 * match on the folded forms — case and accents aside, and a Han, Kana or
 * Hangul seed found inside a longer token — bucketed "found" or
 * "not-found" for the share clause only. It fails open (never throws,
 * never blocks) and may never surface in the interface as a verdict on
 * the writing: ignoring the seed completes the day exactly as using it
 * does (ruling T7).
 */
export function seedPlacement(text: string, seed: string): "found" | "not-found" {
  if (typeof text !== "string" || typeof seed !== "string") return "not-found";
  const seedTokens = searchTokens(foldForSearch(seed)).map((entry) => entry.token);
  if (seedTokens.length === 0) return "not-found";
  const tokens = searchTokens(foldForSearch(text)).map((entry) => entry.token);
  const found = seedTokens.every((seedToken) =>
    tokens.some(
      (token) =>
        token === seedToken ||
        (isCjkToken(seedToken) && token.includes(seedToken)),
    ),
  );
  return found ? "found" : "not-found";
}

// --- search helpers (round 3, decision 4) ---

/**
 * Search `#word` finds tags only, `@name` writers only; anything else
 * searches everywhere. The term keeps its original casing.
 */
export function parseSearch(q: string): { scope: SearchScope; term: string } {
  const trimmed = typeof q === "string" ? q.trim() : "";
  if (trimmed.startsWith("#")) return { scope: "tags", term: trimmed.slice(1).trim() };
  if (trimmed.startsWith("@")) return { scope: "writers", term: trimmed.slice(1).trim() };
  return { scope: "all", term: trimmed };
}

const FOLD_MAP: Record<string, string> = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ł: "l", þ: "th", ð: "d",
};

/**
 * Fold text for matching: lowercase, accents stripped, a few letters
 * spelled out (ß -> ss). Matching is accent-insensitive; highlighting
 * maps back to the original text, accents intact.
 */
export function foldForSearch(text: string): string {
  let folded = "";
  for (const ch of text.toLowerCase().normalize("NFD")) {
    if (/\p{M}/u.test(ch)) continue;
    folded += FOLD_MAP[ch] ?? ch;
  }
  return folded;
}

export type SearchToken = { token: string; start: number; end: number };

/** Letter-and-number runs in already-folded text, with code-unit spans. */
export function searchTokens(folded: string): SearchToken[] {
  const tokens: SearchToken[] = [];
  for (const match of folded.matchAll(/[\p{L}\p{N}]+/gu)) {
    tokens.push({ token: match[0], start: match.index, end: match.index + match[0].length });
  }
  return tokens;
}

function trigramSet(folded: string): Set<string> {
  const points = Array.from(folded);
  const padded = [" ", " ", ...points, " "];
  const set = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i += 1) {
    set.add(padded.slice(i, i + 3).join(""));
  }
  return set;
}

function trigramSimilarityFolded(fa: string, fb: string): number {
  if (fa === fb) return 1;
  if (fa === "" || fb === "") return 0;
  const ta = trigramSet(fa);
  const tb = trigramSet(fb);
  let shared = 0;
  for (const gram of ta) {
    if (tb.has(gram)) shared += 1;
  }
  const union = ta.size + tb.size - shared;
  return union === 0 ? 1 : shared / union;
}

/** Trigram similarity (Jaccard over padded trigrams) of the folded forms, 0..1. */
export function trigramSimilarity(a: string, b: string): number {
  return trigramSimilarityFolded(foldForSearch(a), foldForSearch(b));
}

const CJK_TOKEN_RE =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u;

/** True when every character is Han, Kana or Hangul: no word spaces to tokenise on. */
function isCjkToken(foldedToken: string): boolean {
  return foldedToken !== "" && CJK_TOKEN_RE.test(foldedToken);
}

/**
 * Score two already-folded tokens. Tiers, highest first: exact 1;
 * text token starts with the query 0.8; a Han/Kana/Hangul query found
 * inside a longer token 0.7 (flows#2: unigram/bigram substring, so a
 * one-character or non-initial CJK query still matches); the query
 * extending a near-complete token by at most two characters 0.8 (a
 * much longer query over a short token — "backerei" over "back" — is
 * not a prefix hit, flows#5); otherwise trigram similarity scaled
 * under every tier above, floored at 0.35 similarity. A length-ratio
 * pre-filter (code#8) skips pairs whose trigram Jaccard cannot reach
 * the floor: set sizes track token length, so the ratio bounds it.
 */
function scoreFoldedTokens(q: string, t: string, queryIsCjk?: boolean): number {
  if (q === "" || t === "") return 0;
  if (t === q) return 1;
  if (t.startsWith(q)) return 0.8;
  if ((queryIsCjk ?? isCjkToken(q)) && t.includes(q)) return 0.7;
  if (q.startsWith(t) && t.length >= 3 && q.length - t.length <= 2) return 0.8;
  const lo = Math.min(q.length, t.length);
  const hi = Math.max(q.length, t.length);
  if (hi === 0 || lo / hi < 0.35) return 0;
  const similarity = trigramSimilarityFolded(q, t);
  return similarity >= 0.35 ? similarity * 0.6 : 0;
}

/**
 * How a query token matches a text token, both folded by this helper:
 * exact 1, prefix 0.8, CJK contained 0.7, otherwise trigram similarity
 * scaled under the prefix tier (so exact and prefix matches always
 * rank above fuzzy ones), or 0 when the fuzzy match is too weak.
 */
export function tokenMatchScore(queryToken: string, token: string): number {
  return scoreFoldedTokens(foldForSearch(queryToken), foldForSearch(token));
}

/**
 * Spans of `text` (original code units, accents intact) holding the best
 * matches for each query token: exact beats prefix beats fuzzy, and
 * every token tied at the best score rings. A prefix or CJK-contained
 * match marks only the matched characters, never the whole token
 * (flows#5). Ranges come back sorted and merged.
 */
export function highlightRanges(text: string, q: string): [number, number][] {
  const queryTokens = searchTokens(foldForSearch(q)).map((entry) => entry.token);
  if (queryTokens.length === 0 || text === "") return [];
  let folded = "";
  const spans: [number, number][] = [];
  for (const segment of graphemeSegmenter.segment(text)) {
    const foldedGrapheme = foldForSearch(segment.segment);
    for (let i = 0; i < foldedGrapheme.length; i += 1) {
      spans.push([segment.index, segment.index + segment.segment.length]);
    }
    folded += foldedGrapheme;
  }
  const tokens = searchTokens(folded);
  const ranges: [number, number][] = [];
  for (const queryToken of queryTokens) {
    // Every token tied at this query token's best score highlights, so
    // repeated exact matches ring through the snippet; a lone fuzzy
    // match highlights only its one best word. Both sides are already
    // folded here, so scoring never re-folds per pair (code#8).
    const queryIsCjk = isCjkToken(queryToken);
    let bestScore = 0;
    const scores = tokens.map((token) => {
      const score = scoreFoldedTokens(queryToken, token.token, queryIsCjk);
      if (score > bestScore) bestScore = score;
      return score;
    });
    if (bestScore === 0) continue;
    tokens.forEach((token, index) => {
      if (scores[index] !== bestScore) return;
      // Folded-coordinate span of the match itself: the whole token for
      // exact, fuzzy and reverse-prefix hits; only the matched prefix
      // or the contained CJK characters otherwise (flows#5).
      let from = token.start;
      let to = token.end;
      if (token.token !== queryToken && token.token.startsWith(queryToken)) {
        to = token.start + queryToken.length;
      } else if (queryIsCjk && token.token !== queryToken) {
        const at = token.token.indexOf(queryToken);
        if (at > 0) {
          from = token.start + at;
          to = from + queryToken.length;
        }
      }
      const start = spans[from]?.[0] ?? 0;
      const end = spans[to - 1]?.[1] ?? text.length;
      ranges.push([start, end]);
    });
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last !== undefined && range[0] <= last[1]) {
      last[1] = Math.max(last[1], range[1]);
    } else {
      merged.push([range[0], range[1]]);
    }
  }
  return merged;
}

// --- lifecycle email preferences (plan 21, D-54) ---

/** Every lifecycle stream, in preference-centre order. */
export const LIFECYCLE_STREAMS: readonly LifecycleStream[] = [
  "line",
  "digest",
  "invites",
  "bound-month",
  "product-notes",
];

/**
 * The all-off default (plan 21): no stream is preselected anywhere
 * except the weekly letter box at pen-name claim (G1 amended
 * 2026-12-12 by founder: weekly pre-checked at signup — except
 * in the EU/EEA, the UK and Switzerland, where W13 starts it
 * unchecked; the region resolution lives in
 * `src/lib/email/signup-region.ts`). A fresh copy is returned by
 * callers that need to mutate; this constant is frozen shape,
 * not shared state.
 */
export const DEFAULT_EMAIL_PREFERENCES: EmailPreferences = {
  lineCadence: "off",
  lineWindow: null,
  digest: false,
  invites: false,
  boundMonth: false,
  productNotes: false,
  pausedUntil: null,
};

/**
 * Whether consent for one stream is granted under these preferences.
 * The line stream is granted exactly when its cadence is not off;
 * onboarding rides line consent and return touches ride digest
 * consent (plan 21 §Frozen contracts). Pause is not consent state:
 * a paused writer still holds consent, sends merely defer.
 */
/**
 * The cadence the two claim-screen boxes record (G1 amended
 * 2026-12-12): the domain holds one cadence, so both boxes ticked
 * is `daily` — daily includes the weekly letter, and the pair
 * never sends two line letters. Neither ticked is `off` and
 * records no consent. Which box starts ticked is the W13 region
 * call, not this function's: the dialog resolves it through
 * `src/lib/email/signup-region.ts` and merely submits the pair.
 */
export function signupCadence(letters: SignupLetters): LineCadence {
  if (letters.daily === true) {
    return "daily";
  }
  if (letters.weekly === true) {
    return "weekly";
  }
  return "off";
}

export function emailStreamGranted(
  prefs: EmailPreferences,
  stream: LifecycleStream,
): boolean {
  switch (stream) {
    case "line":
      return prefs.lineCadence !== "off";
    case "digest":
      return prefs.digest;
    case "invites":
      return prefs.invites;
    case "bound-month":
      return prefs.boundMonth;
    case "product-notes":
      return prefs.productNotes;
  }
}
