import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Privacy headers owned by plan 14b (07/10 handoffs): search words
  // never reach logs via Referer, the magic-link continue page leaks
  // nothing to third parties, and /me (per-account counts and
  // anonymous work) is never stored by shared caches.
  async headers() {
    return [
      {
        source: "/search",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/sign-in/continue",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: "/me",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      {
        source: "/me/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
    ];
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
