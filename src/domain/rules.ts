// Pure product rules from docs/CONCEPT.md. No React, no I/O.
import type { ClientState, Me, Thread, HandId, WriterProfile } from "./types";

export const SPOOL_WORDS = 100;
export const STITCH_MAX_WORDS = 50;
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

export function countWords(text: string): number {
  let count = 0;
  for (const token of text.split(/\s+/u)) {
    if (token !== "" && hasLetterOrDigit(token)) {
      count += 1;
    }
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

/** null if valid. 3–20 chars, letters/digits/space/._- , at least one letter or digit. */
export function validatePenName(name: string): "length" | "characters" | null {
  const trimmed = name.trim();
  if (trimmed.length < 3 || trimmed.length > 20) {
    return "length";
  }
  if (!/^[\p{L}\p{N} ._-]+$/u.test(trimmed) || !hasLetterOrDigit(trimmed)) {
    return "characters";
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

/** A thread leaves every feed only when its opening stitch is by a blocked hand. */
function openingBlocked(thread: Thread, me: Me | null): boolean {
  const opening = thread.stitches[0];
  return opening !== undefined && isHandBlocked(me, thread.id, opening.hand);
}

export function openFeed(state: ClientState): Thread[] {
  const seedDate = localDate(state.now);
  // Reading is always free: list every open, not-full thread regardless of
  // canAddStitch. Only a blocked opening hand removes a thread.
  const eligible = state.threads.filter(
    (thread) =>
      thread.knottedAt === null && !isFull(thread) && !openingBlocked(thread, state.me),
  );
  const hashes = new Map<string, number>();
  for (const thread of eligible) {
    hashes.set(thread.id, hashSeed(`${seedDate}:${thread.id}`));
  }
  eligible.sort((a, b) => {
    if (a.stitches.length !== b.stitches.length) {
      return a.stitches.length - b.stitches.length;
    }
    const hashA = hashes.get(a.id) ?? 0;
    const hashB = hashes.get(b.id) ?? 0;
    if (hashA !== hashB) {
      return hashA - hashB;
    }
    if (a.id < b.id) {
      return -1;
    }
    if (a.id > b.id) {
      return 1;
    }
    return 0;
  });
  return eligible;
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

// --- social (contracts; implemented by the core work package) ---
/** null if the pen name has no named stitches and isn't me */
export function writerProfile(state: ClientState, penName: string): WriterProfile | null {
  void state; void penName;
  throw new Error("todo");
}
/** any participant (signed in, has a stitch in it) may invite while the thread is open */
export function canInvite(thread: Thread, me: Me | null): boolean {
  void thread; void me;
  throw new Error("todo");
}
/** pen names to suggest for an invite: followed first, then other named writers seen in threads; excludes me and anyone who couldn't stitch next (latest hand, or already 2 stitches) */
export function inviteCandidates(state: ClientState, thread: Thread): string[] {
  void state; void thread;
  throw new Error("todo");
}
/** today's seed threads (thread.seed === state.seed): open ones first (fewest stitches), then knotted */
export function seedFeed(state: ClientState): Thread[] {
  void state;
  throw new Error("todo");
}
