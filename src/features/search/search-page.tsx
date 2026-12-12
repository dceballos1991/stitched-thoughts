"use client";

// The shareable /search page (round 3, WP2; privacy F10): the same
// panel as the header sheet, with every group in full and paging by
// limit. Words arrive in the URL (?q=…) from a tag link, a see-all or a
// copied address, and land on exactly those results — but typing never
// writes them back into the address. Only an explicit submit puts
// words in the URL, so search terms stay out of history, logs and
// shared links unless someone deliberately shares them.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useStitched } from "@/data/provider";
import { Text } from "@/ui";
import { SearchPanel } from "./search-panel";

const PAGE_LIMIT = 20;
const PAGE_STEP = 20;

export function SearchPage(): ReactNode {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const ready = useStitched((state) => state.ready);
  const urlQuery = searchParams.get("q") ?? "";

  const [query, setQuery] = useState(urlQuery);
  const [allLanguages, setAllLanguages] = useState(false);
  const [limit, setLimit] = useState(PAGE_LIMIT);

  const queryRef = useRef(query);
  const seenUrlQueryRef = useRef(urlQuery);

  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  // A navigation (a tag row, see-all, a pasted address) carries new
  // words in; our own typing writes them out below without looping back.
  useEffect(() => {
    if (urlQuery === seenUrlQueryRef.current) {
      return;
    }
    seenUrlQueryRef.current = urlQuery;
    if (urlQuery !== queryRef.current) {
      setQuery(urlQuery);
      setLimit(PAGE_LIMIT);
    }
  }, [urlQuery]);

  // Privacy F10: typing never writes the words into the address bar.
  // The URL changes only on an explicit submit (below) or a deliberate
  // navigation here (tag link, see-all, pasted address).

  if (!ready) {
    return null;
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <Text as="h1" variant="display">
          search.
        </Text>
        <SearchPanel
          query={query}
          onQueryChange={(next) => {
            setQuery(next);
            setLimit(PAGE_LIMIT);
          }}
          allLanguages={allLanguages}
          onAllLanguagesChange={setAllLanguages}
          limit={limit}
          variant="page"
          onSubmitQuery={() => {
            if (query.trim() !== "" && query !== urlQuery) {
              router.replace(`${pathname}?q=${encodeURIComponent(query)}`, { scroll: false });
            }
          }}
          onLoadMore={() => setLimit((current) => current + PAGE_STEP)}
        />
      </div>
    </div>
  );
}
