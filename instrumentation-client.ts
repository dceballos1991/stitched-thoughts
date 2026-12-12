// Next.js client instrumentation (plan 13). Next 16 runs this file before
// hydration; loading the client Sentry config here is what makes
// sentry.client.config.ts live, since the legacy auto-loaded filename no
// longer exists. The config itself scrubs and drops compose, search, and
// sign-in route events wholesale.
import "./sentry.client.config";
