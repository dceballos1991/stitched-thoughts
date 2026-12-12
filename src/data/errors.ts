// Clients reject with StitchedError; the UI maps codes to copy (never shows `message`).
import type { StitchBlock } from "@/domain/rules";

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
  | "unknown";

export class StitchedError extends Error {
  constructor(public readonly code: StitchedErrorCode, message?: string) {
    super(message ?? code);
    this.name = "StitchedError";
  }
}

export function errorCode(error: unknown): StitchedErrorCode {
  return error instanceof StitchedError ? error.code : "unknown";
}
