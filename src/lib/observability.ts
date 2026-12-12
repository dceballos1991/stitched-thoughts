import * as Sentry from "@sentry/nextjs";

// Server error capture (plan 13, D-45/S22). Only an error code and name are
// ever sent: provider and database texts routinely embed emails, stitch
// text, and SQL parameters, so the thrown value's text is never read here.
// Context is an allowlist of route and job names plus error codes.

export interface ServerErrorContext {
  /** Route or action name, e.g. "publish-stitch". Never a URL with a query. */
  route?: string;
  /** Job name for background work, e.g. "nightly-stats". */
  job?: string;
  /**
   * Stable error code, e.g. a StitchedErrorCode. Wins over any code on
   * the error. The plan-20 codes (`not-a-stitch`, `second-read`) are
   * ordinary codes here and pass CODE_PATTERN unchanged (D-53 sweep:
   * this module has no exhaustive code table to extend).
   */
  code?: string;
}

const LABEL_PATTERN = /^[a-zA-Z0-9/_.\-:]{1,128}$/;
const CODE_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const NAME_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

function safeLabel(value: string | undefined): string | undefined {
  return value !== undefined && LABEL_PATTERN.test(value) ? value : undefined;
}

function safeCode(value: string | undefined): string | undefined {
  return value !== undefined && CODE_PATTERN.test(value) ? value : undefined;
}

function errorName(thrown: unknown): string {
  if (thrown instanceof Error) {
    return NAME_PATTERN.test(thrown.name) ? thrown.name : "Error";
  }
  if (typeof thrown === "object" && thrown !== null && "name" in thrown) {
    const name = (thrown as { name: unknown }).name;
    if (typeof name === "string" && NAME_PATTERN.test(name)) {
      return name;
    }
  }
  return "UnknownError";
}

function errorCode(thrown: unknown): string | undefined {
  if (typeof thrown === "object" && thrown !== null && "code" in thrown) {
    const code = (thrown as { code: unknown }).code;
    if (typeof code === "string") {
      return safeCode(code);
    }
  }
  return undefined;
}

/**
 * Send one server error to Sentry carrying its name and code only.
 * Disallowed context values are dropped silently. Safe to call when Sentry
 * is uninitialised (no DSN): the SDK then discards the event.
 */
export function captureServerError(
  thrown: unknown,
  context: ServerErrorContext = {},
): void {
  const name = errorName(thrown);
  const code = safeCode(context.code) ?? errorCode(thrown);
  const route = safeLabel(context.route);
  const job = safeLabel(context.job);

  const tags: Record<string, string> = {};
  if (route !== undefined) tags["route"] = route;
  if (job !== undefined) tags["job"] = job;
  if (code !== undefined) tags["code"] = code;

  const observability: Record<string, string> = {};
  if (route !== undefined) observability["route"] = route;
  if (job !== undefined) observability["job"] = job;
  if (code !== undefined) observability["code"] = code;

  Sentry.captureEvent({
    level: "error",
    exception: { values: [{ type: name, value: name }] },
    tags,
    contexts: { observability },
  });
}
