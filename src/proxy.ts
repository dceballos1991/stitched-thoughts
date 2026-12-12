import { NextResponse } from "next/server";

// Admin no-store header (plan 10). The moderation queue is
// steward/owner-gated and carries reporter-weight data only inside
// that gate; it must never sit in a shared cache. Response headers
// cannot be set from a Server Component in Next 16 (headers() is
// read-only there), so this proxy stamps the intended pair. Note
// the framework then forces `Cache-Control: no-store` on this
// dynamic page (verified live), which is stricter than the pair —
// the proxy stamp documents intent and covers any future static
// rendering. Outside plan 10's Owns list (deviation recorded in
// build-notes): 14b owns the next.config headers edit and may fold
// this in later.

export function proxy() {
  const response = NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/admin/:path*"],
};
