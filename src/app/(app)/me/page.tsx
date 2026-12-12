import type { Metadata } from "next";
import { MePage } from "@/features/me/profile";
import { NOINDEX_ROBOTS } from "@/lib/seo/indexing";

// /me is per-account and never cached (plan 14b): Cache Components
// rejects the force-dynamic export (plan 10 finding), so the
// framework's dynamic rendering plus the next.config
// Cache-Control: private, no-store header carry it instead.
//
// Metadata (SEO-A): /me holds the most sensitive surface on the
// site — per-account counts and the anonymous-stitch list — so it
// is noindex in every mode, meta and (via the proxy) header alike.
export const metadata: Metadata = {
  title: "me",
  robots: NOINDEX_ROBOTS,
};

export default function MeRoute() {
  return <MePage />;
}
