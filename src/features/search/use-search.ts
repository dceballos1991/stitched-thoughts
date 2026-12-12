"use client";

// The debounced search seam (round 3, WP2): the UI never searches the
// snapshot itself — every keystroke settles for 150ms, then
// client.search runs. The client caps each group at `limit`; we ask for
// one more than we will show so a truncated group is known exactly and
// the sheet can offer see-all only when more rows truly exist.
import { useEffect, useRef, useState } from "react";
import { useClient } from "@/data/provider";
import { parseSearch } from "@/domain/rules";
import type { SearchResults } from "@/domain/types";
import type { TruncatedGroups } from "./results";

export const SEARCH_DEBOUNCE_MS = 150;

export type SearchOutcome = {
  /** Display rows, already sliced to the caller's limit; null before the first answer. */
  results: SearchResults | null;
  /** True per group when the client had (at least) one more row than shown. */
  truncated: TruncatedGroups;
  loading: boolean;
  failed: boolean;
};

const NO_TRUNCATION: TruncatedGroups = { writers: false, tags: false, threads: false };

export function useSearchResults({
  query,
  limit,
  allLanguages,
  enabled,
}: {
  query: string;
  /** Rows shown per group; the fetch asks for one more to learn truncation. */
  limit: number;
  allLanguages: boolean;
  enabled: boolean;
}): SearchOutcome {
  const client = useClient();
  const [results, setResults] = useState<SearchResults | null>(null);
  const [truncated, setTruncated] = useState<TruncatedGroups>(NO_TRUNCATION);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const sequenceRef = useRef(0);

  const term = parseSearch(query).term;
  const active = enabled && term.trim() !== "";

  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = setTimeout(() => {
      sequenceRef.current += 1;
      const sequence = sequenceRef.current;
      setLoading(true);
      void client
        .search({ q: query, allLanguages, limit: limit + 1 })
        .then((found) => {
          if (sequenceRef.current !== sequence) return;
          setTruncated({
            writers: found.writers.length > limit,
            tags: found.tags.length > limit,
            threads: found.threads.length > limit,
          });
          setResults({
            writers: found.writers.slice(0, limit),
            tags: found.tags.slice(0, limit),
            threads: found.threads.slice(0, limit),
          });
          setFailed(false);
          setLoading(false);
        })
        .catch(() => {
          if (sequenceRef.current !== sequence) return;
          setFailed(true);
          setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      // A response for the previous words must never land after typing moved on.
      sequenceRef.current += 1;
    };
  }, [client, query, term, limit, allLanguages, enabled, active]);

  // While inactive the outcome is empty by derivation, never by an
  // effect resetting state; while a fetch is pending the previous
  // answer stays on screen and an old failure stands down.
  return {
    results: active ? results : null,
    truncated: active ? truncated : NO_TRUNCATION,
    loading: active && loading,
    failed: active && failed && !loading,
  };
}

/** A few much-used tags for the empty state's starting points. */
export function useStartTags(enabled: boolean): string[] {
  const client = useClient();
  const [tags, setTags] = useState<string[]>([]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    void client
      .suggestTags("")
      .then((suggested) => {
        if (!cancelled) {
          setTags(suggested.slice(0, 5));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTags([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, enabled]);

  return tags;
}
