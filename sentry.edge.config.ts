import * as Sentry from "@sentry/nextjs";
import { scrubSentryEvent } from "./src/lib/sentry-scrub";

// Edge Sentry init (plan 13, D-45). Loaded by instrumentation.ts in the Edge
// runtime only; `@sentry/nextjs` resolves to its edge build there. Same
// posture as the server config: no DSN, no init; no personal data, no
// breadcrumbs, no tracing; every event passes the shared scrubber.
const dsn = process.env.SENTRY_DSN?.trim();

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    beforeSend: (event) => scrubSentryEvent(event),
  });
}
