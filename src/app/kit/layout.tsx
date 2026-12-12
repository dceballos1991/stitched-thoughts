import type { Metadata } from "next";
import type { ReactNode } from "react";
import { NOINDEX_ROBOTS } from "@/lib/seo/indexing";

// The kit pages are client components and cannot export metadata,
// so the fence lives here (SEO-A): internal demos with sample
// stitch text are noindex in every mode and disallowed in
// robots.txt. Kit stays non-public.
export const metadata: Metadata = {
  title: "kit",
  robots: NOINDEX_ROBOTS,
};

export default function KitLayout({ children }: { children: ReactNode }) {
  return children;
}
