// Small pure helpers for reading: labels, relative time, word truncation.
import { countWords, threadWords } from "@/domain/rules";
import type { Form, Stitch, Thread } from "@/domain/types";

export const FORM_LABELS: Record<Form, string> = {
  story: "Story",
  poem: "Poem",
  lyric: "Lyric",
  fragment: "Fragment",
};

export function handCount(thread: Thread): number {
  const hands = new Set<string>();
  for (const stitch of thread.stitches) {
    hands.add(stitch.hand);
  }
  return hands.size;
}

export function handsLabel(thread: Thread): string {
  const count = handCount(thread);
  return count === 1 ? "1 hand" : `${count} hands`;
}

export function wordsLabel(count: number): string {
  return count === 1 ? "1 word" : `${count} words`;
}

/** Compact relative time, e.g. "2h" (short) and "2h ago" (long). */
export function ago(iso: string, nowIso: string): { short: string; long: string } {
  const diffMs = Date.parse(nowIso) - Date.parse(iso);
  if (Number.isNaN(diffMs) || diffMs < 60_000) {
    return { short: "just now", long: "just now" };
  }
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) {
    return { short: `${minutes}m`, long: `${minutes}m ago` };
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return { short: `${hours}h`, long: `${hours}h ago` };
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return { short: `${days}d`, long: `${days}d ago` };
  }
  const weeks = Math.floor(days / 7);
  if (weeks < 5) {
    return { short: `${weeks}w`, long: `${weeks}w ago` };
  }
  return { short: `${days}d`, long: `${days}d ago` };
}

function hasLetterOrDigit(token: string): boolean {
  return /[\p{L}\p{N}]/u.test(token);
}

/**
 * Cut text after `maxWords` counted words (same counting as the domain),
 * preserving the original whitespace and line breaks up to the cut.
 */
export function truncateWords(text: string, maxWords: number): { text: string; hasMore: boolean } {
  if (maxWords <= 0) {
    return { text: "", hasMore: countWords(text) > 0 };
  }
  let counted = 0;
  for (const match of text.matchAll(/\S+/gu)) {
    if (!hasLetterOrDigit(match[0])) {
      continue;
    }
    counted += 1;
    if (counted === maxWords) {
      const end = (match.index ?? 0) + match[0].length;
      const cut = text.slice(0, end);
      return { text: cut, hasMore: countWords(text) > maxWords };
    }
  }
  return { text, hasMore: false };
}

/** The opening words that stand in when a thread has no title. */
export function openingWords(thread: Thread): string {
  const opening: Stitch | undefined = thread.stitches[0];
  if (opening === undefined) {
    return "";
  }
  const { text, hasMore } = truncateWords(opening.text.trim(), 6);
  return hasMore ? `${text}…` : text;
}

export type DisplayStitch = { stitch: Stitch; index: number };

/** Stitches to show in a card: whole stitches up to the word limit, the last one cut. */
export function cardStitches(thread: Thread, maxWords = 90): { stitches: DisplayStitch[]; hasMore: boolean } {
  const stitches: DisplayStitch[] = [];
  let used = 0;
  for (let index = 0; index < thread.stitches.length; index += 1) {
    const stitch = thread.stitches[index];
    if (stitch === undefined) {
      continue;
    }
    const remaining = maxWords - used;
    if (remaining <= 0) {
      break;
    }
    const words = countWords(stitch.text);
    if (words <= remaining) {
      stitches.push({ stitch, index });
      used += words;
    } else {
      const cut = truncateWords(stitch.text, remaining);
      stitches.push({ stitch: { ...stitch, text: cut.text }, index });
      used = maxWords;
      break;
    }
  }
  return { stitches, hasMore: threadWords(thread) > maxWords };
}
