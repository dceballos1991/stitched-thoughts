// Pure product rules from docs/CONCEPT.md. No React, no I/O.
import type { ClientState, Me, Thread, HandId } from "./types";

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

export declare function countWords(text: string): number;
export declare function localDate(iso: string): string;
export declare function wordsLeftToday(me: Me | null): number;
export declare function threadWords(thread: Thread): number;
export declare function myHand(thread: Thread): HandId | null;
export declare function canAddStitch(thread: Thread, me: Me | null): { ok: true } | { ok: false; reason: StitchBlock };
export declare function canKnot(thread: Thread, me: Me | null): boolean;
export declare function isFull(thread: Thread): boolean;
/** hand -> 1..6, in order of first stitch, cycling after 6 */
export declare function threadColors(thread: Thread): Map<HandId, number>;
export declare function keptDays(keptDates: string[], todayIso: string): {
  total: number;
  currentRun: number;
  keptToday: boolean;
  freezesLeftThisMonth: number;
  /** every day of today's month: kept, frozen (bridged by a freeze), missed, or future */
  month: { date: string; state: "kept" | "frozen" | "missed" | "future" }[];
};
export declare function openFeed(state: ClientState): Thread[];
export declare function knottedFeed(state: ClientState): Thread[];
export declare function followingFeed(state: ClientState): Thread[];
