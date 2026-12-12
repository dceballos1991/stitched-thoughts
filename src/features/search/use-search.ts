"use client";

// The debounced search seam (round 3, WP2; plan 14b transport): the
// UI never searches the snapshot itself — every keystroke settles for
// 150ms, then client.search runs as a POST Server Action with the
// words in the body, never the URL. No client limit is sent (plan
// 14b): the server default caps each group at 20 (clamped to 50
// server-side, plan 07); display caps (sheet 5, page 20) slice what
// came back, and see-all offers when more came back than the sheet
// shows.
//
// Results are keyed by the request that produced them (code#7): while a
// new search is pending, the previous answer is never presented as
// current under the new words — the panel shows "searching." instead,
// and a late stale resolution is dropped by the sequence guard.
import { useEffect, useRef, useState } from "react";
import { useClient } from "@/data/provider";
import { parseSearch } from "@/domain/rules";
import type { SearchResults } from "@/domain/types";

export const SEARCH_DEBOUNCE_MS = 150;

export type SearchOutcome = {
  /** Server rows (each group server-capped); null before the first answer for the current request. */
  results: SearchResults | null;
  loading: boolean;
  failed: boolean;
};

type Settled = { key: string; results: SearchResults };

export function useSearchResults({
  query,
  allLanguages,
  enabled,
}: {
  query: string;
  allLanguages: boolean;
  enabled: boolean;
}): SearchOutcome {
  const client = useClient();
  const [settled, setSettled] = useState<Settled | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const sequenceRef = useRef(0);

  const term = parseSearch(query).term;
  const active = enabled && term.trim() !== "";
  const requestKey = JSON.stringify([query, allLanguages]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const key = requestKey;
    const timer = setTimeout(() => {
      sequenceRef.current += 1;
      const sequence = sequenceRef.current;
      void client
        .search({ q: query, allLanguages })
        .then((found) => {
          if (sequenceRef.current !== sequence) return;
          setSettled({ key, results: found });
          setFailedKey(null);
        })
        .catch(() => {
          if (sequenceRef.current !== sequence) return;
          setFailedKey(key);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      // A response for the previous words must never land after typing moved on.
      sequenceRef.current += 1;
    };
  }, [client, query, term, allLanguages, enabled, active, requestKey]);

  // While inactive the outcome is empty by derivation, never by an
  // effect resetting state; while the current request has no answer
  // yet the outcome is loading (or failed), never the previous rows.
  const current = active && settled !== null && settled.key === requestKey ? settled : null;
  const failed = active && failedKey === requestKey;
  return {
    results: current !== null ? current.results : null,
    loading: active && current === null && !failed,
    failed,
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
