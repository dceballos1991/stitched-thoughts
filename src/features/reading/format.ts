// Small pure helpers for reading: labels, relative time, word truncation.
import { errorCode } from "@/data/errors";
import { countWords, languageName, primaryLanguageSubtag, strandPaths } from "@/domain/rules";
import type { Form, Stitch, Thread } from "@/domain/types";

/** A language code as readers see it in lowercase UI copy ("es" -> "spanish"); undetected reads "undetermined". */
export function languageLabel(code: string): string {
  const primary = primaryLanguageSubtag(code);
  if (primary === "und") {
    return "undetermined";
  }
  if (primary === "") {
    return code.trim().toLowerCase();
  }
  return languageName(code).toLowerCase();
}

/** UI copy for a rejected client call. Codes map to copy; `error.message` is never shown. */
export function errorToastCopy(error: unknown): string {
  switch (errorCode(error)) {
    case "signed-out":
      return "sign in to do that.";
    case "not-found":
      return "that isn't here anymore.";
    case "not-allowed":
      return "that isn't allowed here.";
    case "knotted":
      return "this thread is already knotted.";
    case "thread-full":
      return "this thread is full.";
    default:
      return "something went wrong. try again.";
  }
}

export const FORM_LABELS: Record<Form, string> = {
  story: "story",
  poem: "poem",
  lyric: "lyric",
  fragment: "fragment",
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

/**
 * A split thread's strand count — "3 strands." — named once on its
 * card, in the read action ("read 3 strands."). An unsplit thread
 * (one strand) says nothing, so its card reads exactly as before.
 */
export function strandsLabel(thread: Pick<Thread, "strands">): string | null {
  const count = thread.strands.length;
  return count > 1 ? `${count} strands.` : null;
}

/**
 * Whether a stitch began a new strand (strands round, ST3): it continues
 * a parent whose first continuation is an earlier stitch — it is a
 * sibling, not the line's next step. Bell copy is path-only: a stitch on
 * its own path is "continued", a sibling that split the thread away is
 * "started a strand". Unknown stitches read as continuations.
 */
export function bellStitchStartsStrand(thread: Thread, stitchId: string): boolean {
  const stitch = thread.stitches.find((entry) => entry.id === stitchId);
  if (stitch === undefined || stitch.parentStitchId === null) {
    return false;
  }
  const parentId = stitch.parentStitchId;
  const siblings = thread.stitches.filter((entry) => entry.parentStitchId === parentId);
  return siblings.length > 1 && siblings[0]?.id !== stitch.id;
}

/**
 * The end stitch of the strand a stitch lies on (strands round, ST3):
 * the `?s=<endStitchId>` a bell landing names so the reader arrives on
 * the stitch's own strand. A stitch on a shared prefix lies on several
 * strands; the one ending at the stitch wins, else the first-created
 * strand through it. Null when the stitch is not in the thread.
 */
export function strandEndForStitch(thread: Thread, stitchId: string): string | null {
  const containing = strandPaths(thread).filter((path) =>
    path.some((stitch) => stitch.id === stitchId),
  );
  if (containing.length === 0) {
    return null;
  }
  const endingHere = containing.find((path) => path[path.length - 1]?.id === stitchId);
  const path = endingHere ?? containing[0];
  return path?.[path.length - 1]?.id ?? null;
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

/**
 * A thread's display name for context: its title, or the opening words
 * when it has none. Used in accessible names ("keep …", "add a stitch
 * to …") and document titles.
 */
export function threadLabel(thread: Thread): string {
  return thread.title !== null && thread.title !== "" ? thread.title : openingWords(thread);
}

/**
 * Language attributes for a thread's article (seo-c, quality Q5):
 * screen readers pronounce stitches with the thread's own rules,
 * and right-to-left threads (the set detectLanguage can return)
 * lay out right-to-left. "und" (undetermined) omits lang entirely —
 * there is no evidence to pronounce by. The seam and knot offsets
 * stay physical-left for now; mirroring them for RTL needs a visual
 * pass with an RTL seed (recorded in docs/backend/build-notes.md).
 */
const RTL_LANGUAGES = new Set(["ar", "fa", "ur", "he"]);

export function threadLangAttrs(thread: Pick<Thread, "lang">): { lang?: string; dir?: "rtl" } {
  const primary = primaryLanguageSubtag(thread.lang);
  if (primary === "" || primary === "und") {
    return {};
  }
  return {
    lang: primary,
    ...(RTL_LANGUAGES.has(primary) ? { dir: "rtl" as const } : {}),
  };
}

/** The opening words that stand in when a thread has no title. */
export function openingWords(thread: Thread): string {
  const opening: Stitch | undefined = thread.stitches[0];
  if (opening === undefined) {
    return "";
  }
  const { text, hasMore } = truncateWords(opening.text.trim(), 6);
  return hasMore ? `${text}...` : text;
}

/** Who moved a thread, in words: the pen name when signed, else someone. */
export function stitchActorName(stitch: Stitch): string {
  return stitch.signature === "named" && stitch.penName !== null ? stitch.penName : "someone";
}

/**
 * The first few words of a stitch, as a quotation: original casing kept,
 * whitespace folded to single spaces. `hasMore` marks a cut, so callers
 * can end the quote with an ellipsis.
 */
export function quoteLead(text: string, maxWords = 6): { text: string; hasMore: boolean } {
  const { text: cut, hasMore } = truncateWords(text.trim(), maxWords);
  const folded = cut.replace(/\s+/gu, " ").trim();
  // Callers end a cut quote with an ellipsis; a sentence stop the cut
  // landed on would read as four dots (flows#2), so the cut drops it.
  return { text: hasMore ? folded.replace(/[.!?,;:]+\s*$/u, "") : folded, hasMore };
}

/** One quiet your-move line: "marrow continued warm milk at midnight." */
export function yourMoveText(actor: string, thread: Thread): string {
  return yourMoveTextForLabel(actor, threadLabel(thread));
}

/**
 * The your-move line split for JSX: the actor and verb in mono, the label
 * quoted in serif italic by the caller. `truncated` marks an
 * opening-words label that already ends in an ellipsis, so no terminal
 * period follows it (that would read as four dots).
 */
export function yourMoveParts(
  actor: string,
  threadLabelText: string,
): { actor: string; label: string; truncated: boolean } {
  const label = threadLabelText.toLowerCase();
  return { actor, label, truncated: label.endsWith("...") };
}

/** The your-move line from a server-stamped thread label (plan 08 heads). */
export function yourMoveTextForLabel(actor: string, threadLabelText: string): string {
  const { label, truncated } = yourMoveParts(actor, threadLabelText);
  return truncated ? `${actor} continued ${label}` : `${actor} continued ${label}.`;
}

export type DisplayStitch = { stitch: Stitch; index: number };

/**
 * Stitches to show in a card: whole stitches only, up to the word limit.
 * `source` is the visible stitch list; index is the position within it.
 * A first stitch longer than the limit still shows whole (stitches cap at 50 words).
 */
export function cardStitches(
  thread: Thread,
  source: Stitch[] = thread.stitches,
  maxWords = 90,
): { stitches: DisplayStitch[]; hasMore: boolean; moreCount: number } {
  const stitches: DisplayStitch[] = [];
  let used = 0;
  for (let index = 0; index < source.length; index += 1) {
    const stitch = source[index];
    if (stitch === undefined) {
      continue;
    }
    const words = countWords(stitch.text);
    if (words <= maxWords - used || stitches.length === 0) {
      stitches.push({ stitch, index });
      used += words;
    }
    if (used >= maxWords) {
      break;
    }
    if (words > maxWords - used) {
      break;
    }
  }
  const moreCount = source.length - stitches.length;
  return { stitches, hasMore: moreCount > 0, moreCount };
}
