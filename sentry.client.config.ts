import * as Sentry from "@sentry/nextjs";
import { scrubSentryEvent } from "./src/lib/sentry-scrub";

// Client Sentry init (plan 13, D-45). Loaded by instrumentation-client.ts
// before hydration. The scrubber drops client events wholesale on compose,
// search, and sign-in routes (including /sign-in/continue, where no client
// event may fire), so what remains carries code and name only. No DSN means
// no init. No session replay, no tracing, no breadcrumbs, no personal data.
const dsn = process.env.SENTRY_DSN?.trim();

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    beforeSend: (event) => scrubSentryEvent(event),
  });
}
