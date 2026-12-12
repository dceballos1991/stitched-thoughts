// Database/write failure -> StitchedError code mapping (plan 05,
// D-13). Server Actions throw only StitchedError codes; the thrown
// message is never the provider text (UI maps codes to copy, and
// provider/Drizzle messages can embed emails, stitch text, and SQL
// parameters — D-45). Unexpected failures additionally report to
// Sentry through plan 13's captureServerError with name/code only.
import { StitchedError, type StitchedErrorCode } from "@/data/errors";
import { captureServerError } from "@/lib/observability";

/** The D-39 conditional spool upsert returned no row (pool exhausted). */
export class SpoolExhaustedError extends Error {
  constructor() {
    super("spool exhausted");
    this.name = "SpoolExhaustedError";
  }
}

/**
 * insert_author_link reported the (writer, clientMutationId) unique
 * already taken by a concurrent winner: the caller's transaction must
 * roll back and re-run the mutation lookup in a fresh transaction
 * (plan 05 step 7). Internal control flow, never a client code.
 */
export class ReplayConflictError extends Error {
  constructor() {
    super("mutation replay conflict");
    this.name = "ReplayConflictError";
  }
}

type PgErrorShape = {
  code?: unknown;
  constraint_name?: unknown;
  constraint?: unknown;
  message?: unknown;
};

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Map any thrown value to a client code. Trigger messages are the
 * 02b guards' own stable texts (22023); constraint names come from
 * the 02a schema. Everything unrecognised is `unknown`.
 * The plan-20 codes (`not-a-stitch`, `second-read`) pass through only
 * as deliberate StitchedErrors from the publish flow — no DB failure
 * shape below ever maps to either (D-53 sweep, WP-C).
 */
export function mapWriteError(error: unknown): StitchedErrorCode {
  if (error instanceof StitchedError) return error.code;
  if (error instanceof SpoolExhaustedError) return "no-words";
  if (error instanceof ReplayConflictError) return "not-allowed";

  const shape = (typeof error === "object" && error !== null ? error : {}) as PgErrorShape;
  const pgCode = asString(shape.code);
  const constraint = asString(shape.constraint_name) || asString(shape.constraint);
  const message = asString(shape.message);

  if (constraint.includes("reports_open_stitch_unique") || constraint.includes("reports_open_mark_unique")) {
    return "not-allowed";
  }
  if (constraint.includes("stitches_thread_seq_unique")) {
    return "twice-in-row";
  }
  if (pgCode === "23505") {
    // Unique violation: duplicate report/invite/notification and any
    // other shape the pre-checks missed refuse generically.
    return "not-allowed";
  }
  if (pgCode === "23503" || pgCode === "P0002" || pgCode === "22P02") {
    return "not-found";
  }
  if (pgCode === "42501") {
    return "not-allowed";
  }
  if (pgCode === "22023" || pgCode === "23514") {
    if (message.includes("twice in a row")) return "twice-in-row";
    if (message.includes("third stitch by the same hand")) return "max-per-hand";
    if (
      message.includes("thread is knotted") ||
      message.includes("already has 8 stitches") ||
      message.includes("strand path is full")
    ) {
      return "knotted";
    }
    return "not-allowed";
  }
  return "unknown";
}

/**
 * Convert any failure at a write boundary to the StitchedError the
 * action throws. Deliberate StitchedErrors pass through untouched;
 * `unknown` outcomes are also reported (code only, never text).
 */
export function asStitchedError(error: unknown, route: string): StitchedError {
  if (error instanceof StitchedError) return error;
  const code = mapWriteError(error);
  if (code === "unknown") {
    try {
      captureServerError(error, { route, code });
    } catch {
      // Reporting must never mask the mapped failure.
    }
  }
  return new StitchedError(code);
}
