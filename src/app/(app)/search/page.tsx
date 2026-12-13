import { Suspense } from "react";
import type { Metadata } from "next";
import { SearchPage } from "@/features/search/search-page";
import { SearchShell } from "@/features/reading/shells";
import { NOINDEX_ROBOTS } from "@/lib/seo/indexing";

// Search is never indexable in any mode (S5, F10): an indexed
// ?q= page would answer "does this phrase exist" for anonymous
// text. The title stays static — this module deliberately never
// reads searchParams, so typed words can reach no tag.
export const metadata: Metadata = {
  title: "search",
  robots: NOINDEX_ROBOTS,
};

/* The words live in the URL (?q=…); useSearchParams inside SearchPage
   reads them, so this boundary is the Suspense the hook requires. */
export default function SearchRoute() {
  return (
    <Suspense fallback={<SearchShell />}>
      <SearchPage />
    </Suspense>
  );
}
