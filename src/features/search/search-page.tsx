"use client";

// The /search page (plan 14b transport): the same panel as the header
// sheet, with every group the server returns (20 per group; no client
// limit is sent). Typing is a POST Server Action with the words in
// the body — never the URL. An incoming ?q= entry link (a tag row or
// a deliberate share) is read once on mount into memory, then stripped
// from the address bar via history.replaceState, so the words never
// rest in the URL, history or logs (F10 deliberate-share trade-off).
import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useStitched } from "@/data/provider";
import { Text } from "@/ui";
import { SearchPanel } from "./search-panel";
import { SearchShell } from "@/features/reading/shells";

const PAGE_LIMIT = 20;

export function SearchPage(): ReactNode {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const ready = useStitched((state) => state.ready);
  const urlQuery = searchParams.get("q") ?? "";

  const [query, setQuery] = useState(urlQuery);
  const [allLanguages, setAllLanguages] = useState(false);
  const [seenUrlQuery, setSeenUrlQuery] = useState(urlQuery);

  // Entry words live only in memory: strip them from the address bar
  // as soon as they have been read (mount, or a fresh navigation to
  // /search?q=… while this page is already mounted).
  useEffect(() => {
    if (urlQuery !== "") {
      window.history.replaceState(null, "", pathname);
    }
  }, [urlQuery, pathname]);

  // A navigation (a tag row, see-all, a pasted address) carries new
  // words in once (adjusted during render, like the composers' entry
  // captures); typing never writes them back out.
  if (urlQuery !== seenUrlQuery) {
    setSeenUrlQuery(urlQuery);
    if (urlQuery !== "") {
      setQuery(urlQuery);
    }
  }

  if (!ready) {
    return <SearchShell />;
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <Text as="h1" variant="display">
          search.
        </Text>
        <SearchPanel
          query={query}
          onQueryChange={setQuery}
          allLanguages={allLanguages}
          onAllLanguagesChange={setAllLanguages}
          limit={PAGE_LIMIT}
          variant="page"
          onSubmitQuery={() => {
            // Results are already live from typing; Enter with no row
            // active changes nothing and writes no words anywhere.
          }}
        />
      </div>
    </div>
  );
}
