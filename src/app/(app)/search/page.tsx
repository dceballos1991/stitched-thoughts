import { Suspense } from "react";
import type { Metadata } from "next";
import { SearchPage } from "@/features/search/search-page";

export const metadata: Metadata = {
  title: "search · stitched thoughts",
};

/* The words live in the URL (?q=…); useSearchParams inside SearchPage
   reads them, so this boundary is the Suspense the hook requires. */
export default function SearchRoute() {
  return (
    <Suspense fallback={null}>
      <SearchPage />
    </Suspense>
  );
}
