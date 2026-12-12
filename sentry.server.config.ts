import * as Sentry from "@sentry/nextjs";
import { scrubSentryEvent } from "./src/lib/sentry-scrub";

// Server Sentry init (plan 13, D-45). Loaded by instrumentation.ts in the
// Node.js runtime only. No DSN means no init: dev, previews, and the
// simulator run without error reporting and never warn-spam logs. Personal
// data and breadcrumbs stay off, tracing stays off, and every event passes
// the shared scrubber (code and name only, drop routes wholesale).
const dsn = process.env.SENTRY_DSN?.trim();

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    beforeSend: (event) => scrubSentryEvent(event),
  });
}
