// Next.js server instrumentation (plan 13). `register` runs once per server
// instance and loads the Sentry config for the active runtime; the static
// re-export wires Next's request-error hook into Sentry, whose events the
// shared scrubber reduces to error code and name before sending.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  } else if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

export { captureRequestError as onRequestError } from "@sentry/nextjs";
