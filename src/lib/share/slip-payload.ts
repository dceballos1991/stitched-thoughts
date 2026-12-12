import { countWords } from "@/domain/rules";
import type { Stitch, Thread } from "@/domain/types";

// Consent-safe slip payloads (plan 11, D-42/R4): the data a
// client-generated share slip may carry. Words and bylines travel
// exactly as authored; that is all. No entry carries hand ids, mark
// ids, thread colours, timestamps, counts, or rank, and a
// single-stitch payload carries no colour at all — colour is a
// client-side rendering choice recomputed from the thread the
// reader already holds (plan 14b keeps the current slip rendering
// unchanged, R2). Anonymous stitches contribute words only: the
// builder gate is the stitch signature itself, so an anonymous
// entry leaks no byline, mark, hand, or colour data by construction
// (marketing Ruling 4 is a publishing policy; this builder makes
// the leakage structurally impossible).
//
// Pure and import-light on purpose: the pad/slip UI (plan 14b)
// builds slips client-side from these payloads, with no server OG
// route or bucket in v1.

export type SlipEntry = {
  words: string;
  /** the pen name as authored; null for anonymous (words only) */
  byline: string | null;
};

export type ThreadSlipPayload = {
  kind: "thread";
  /** thread title, else the opening words, mirroring cardHeading */
  heading: string | null;
  threadRef: string;
  entries: SlipEntry[];
};

export type StitchSlipPayload = {
  kind: "stitch";
  stitchRef: string;
  words: string;
  byline: string | null;
};

export type SlipPayload = ThreadSlipPayload | StitchSlipPayload;

/** The byline as authored, or null when the stitch is anonymous. */
export function slipByline(stitch: Stitch): string | null {
  if (
    stitch.signature === "named" &&
    stitch.penName !== null &&
    stitch.penName.trim() !== ""
  ) {
    return stitch.penName;
  }
  return null;
}

function hasLetterOrDigit(token: string): boolean {
  return /[\p{L}\p{N}]/u.test(token);
}

/** First six counted words of the opening, ellipsis when more follow. */
function openingHeading(text: string): string {
  const trimmed = text.trim();
  let counted = 0;
  for (const match of trimmed.matchAll(/\S+/gu)) {
    if (!hasLetterOrDigit(match[0])) {
      continue;
    }
    counted += 1;
    if (counted === 6) {
      const end = (match.index ?? 0) + match[0].length;
      const head = trimmed.slice(0, end);
      return countWords(trimmed) > 6 ? `${head}...` : head;
    }
  }
  return trimmed;
}

function slipHeading(thread: Thread): string | null {
  const title = thread.title?.trim() ?? "";
  if (title !== "") {
    return title;
  }
  const opening = thread.stitches[0];
  if (opening === undefined) {
    return null;
  }
  const heading = openingHeading(opening.text);
  return heading === "" ? null : heading;
}

/** Whole-thread slip data: heading plus one words-only-or-bylined entry per stitch, in thread order. */
export function threadSlipPayload(thread: Thread): ThreadSlipPayload {
  return {
    kind: "thread",
    heading: slipHeading(thread),
    threadRef: thread.id,
    entries: thread.stitches.map((stitch) => ({
      words: stitch.text,
      byline: slipByline(stitch),
    })),
  };
}

/** Single-stitch slip data by id, or null when the stitch is not in the thread. */
export function stitchSlipPayload(
  thread: Thread,
  stitchId: string,
): StitchSlipPayload | null {
  const stitch = thread.stitches.find((candidate) => candidate.id === stitchId);
  if (stitch === undefined) {
    return null;
  }
  return {
    kind: "stitch",
    stitchRef: stitch.id,
    words: stitch.text,
    byline: slipByline(stitch),
  };
}
