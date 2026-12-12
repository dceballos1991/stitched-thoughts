// Clients reject with StitchedError; the UI maps codes to copy (never shows `message`).
import type { StitchBlock } from "@/domain/rules";
import type { Stitch } from "@/domain/types";

export type StitchedErrorCode =
  | StitchBlock
  | "empty"
  | "too-long"
  | "thread-full"
  | "title-too-long"
  | "invalid-pen-name"
  | "invalid-tags"
  | "not-found"
  | "not-allowed"
  | "rate-limited"
  | "offline"
  | "invalid-hand-mark"
  // AI moderation (plan 20, D-53): corroborated tier-1 reject, and the
  // one unpublished state (suspected legal-floor quarantine).
  | "not-a-stitch"
  | "second-read"
  // Strands round (ST0, D-52): the stitch the writer was continuing
  // gained a continuation they had not seen (rules §2). Carries the
  // unseen stitches so the composer can offer its two choices; the
  // draft is untouched and nothing was published or debited.
  | "thread-moved"
  | "unknown";

export class StitchedError extends Error {
  public readonly code: StitchedErrorCode;
  /**
   * Strands collision (rules §2): the stitches that landed under the
   * stitch the writer was continuing while they wrote, in publish
   * order. Present only on a `thread-moved` error; the last of them
   * is the end "add mine after theirs" would continue.
   */
  public readonly newStitches?: Stitch[];

  constructor(code: StitchedErrorCode, message?: string, payload?: { newStitches?: Stitch[] }) {
    super(message ?? code);
    this.name = "StitchedError";
    this.code = code;
    this.newStitches = payload?.newStitches;
  }
}

export function errorCode(error: unknown): StitchedErrorCode {
  return error instanceof StitchedError ? error.code : "unknown";
}
