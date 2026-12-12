import type { NextConfig } from "next";
import { buildHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // seo-c (quality Q1, ruling S7): no X-Powered-By fingerprint, and
  // SRI hashes on built scripts so the staged report-only CSP can
  // stay strict without nonces (nonces would force dynamic
  // rendering and break the prerendered PPR shell).
  poweredByHeader: false,
  experimental: {
    sri: {
      algorithm: "sha256",
    },
  },
  // Header table lives in src/lib/security-headers.ts (unit-tested):
  // sitewide security headers + report-only CSP first, then the
  // per-route privacy rules (search words never reach logs via
  // Referer, the magic-link continue page leaks nothing, /me is
  // never stored by shared caches). In simulator serving (no
  // DATABASE_URL, or the demo flag) every response also carries
  // X-Robots-Tag: noindex (S2).
  async headers() {
    return buildHeaders({
      databaseUrl: process.env.DATABASE_URL,
      enableSim: process.env.NEXT_PUBLIC_ENABLE_SIM,
      sentryDsn: process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN,
      isDev: process.env.NODE_ENV === "development",
    });
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
