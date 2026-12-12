import { StitchedError } from "@/data/errors";
import type { HandMark } from "@/domain/types";

// Hand-mark validation (plan 11, D-42): the sim's
// validateHandMarkInput ported with verbatim semantics — function body
// and constants — because DB checks cannot police jsonb stroke content.
// Every validation failure throws `invalid-hand-mark` (R13/D-13); the
// sim's messages are kept but the UI never shows them. Clearing (null)
// never reaches this function and is always allowed.

export type HandMarkInput = Omit<HandMark, "id" | "createdAt">;

export const HAND_MARK_MAX_STROKES = 6;
export const HAND_MARK_MAX_SERIALIZED_BYTES = 12 * 1024;
export const HAND_MARK_MIN_WIDTH = 10;
export const HAND_MARK_MIN_HEIGHT = 5;
export const HAND_MARK_MAX_SIDE = 2000;
export const HAND_MARK_MAX_ASPECT = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * A drawn hand mark must be a sensible, bounded drawing: at most six
 * outline strokes inside a sane box, at most 12 KB serialised. Every
 * validation failure is "invalid-hand-mark" (R13) — never "too-long",
 * "unknown" or "not-allowed" for a mark the validator rejected.
 * Clearing (null) is always allowed.
 */
export function validateHandMarkInput(mark: HandMarkInput): void {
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
