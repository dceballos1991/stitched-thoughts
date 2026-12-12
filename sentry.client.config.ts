import { scrubSentryEvent } from "./src/lib/sentry-scrub";

// Client Sentry init (plan 13, D-45), made lazy (seo-c, quality Q7):
// the SDK is dynamic-imported only behind NEXT_PUBLIC_SENTRY_DSN,
// which browser bundles inline at build time — absent, the branch
// is statically dead and a no-DSN build ships zero Sentry bytes
// (verified by grep over .next/static/chunks). Server and edge
// configs keep reading SENTRY_DSN; a DSN is public by design, so
// the founder sets the same value in both names. The scrubber
// drops client events wholesale on compose, search, and sign-in
// routes (including /sign-in/continue, where no client event may
// fire), so what remains carries code and name only. No session
// replay, no tracing, no breadcrumbs, no personal data.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();

if (dsn) {
  void import("@sentry/nextjs")
    .then((Sentry) => {
      Sentry.init({
        dsn,
        tracesSampleRate: 0,
        maxBreadcrumbs: 0,
        beforeSend: (event) => scrubSentryEvent(event),
      });
    })
    .catch(() => {
      // Reporting must never break the page it reports on.
    });
}
