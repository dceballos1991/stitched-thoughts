"use client";

// The adaptive search seam (round 3, WP2; plan 14b transport; perf
// items 3+4): the UI never searches the snapshot itself — words ride
// in the POST body, never the URL. Timing is mode-aware:
// - SIM/local: fire immediately (0 ms). The client holds a pre-folded
//   snapshot index, so a keystroke settles in a microtask + render;
//   a debounce there bought nothing but latency.
// - HTTP: a leading-edge fire on the first character of a session
//   (absorbs connection/function cold-start while the user keeps
//   typing), then a short trailing debounce. A query-cache hit
//   (client.cachedSearch, item 2) bypasses the debounce entirely —
//   backspace/overshoot corrections paint instantly.
// No client limit is sent (plan 14b): the server default caps each
// group at 20 (clamped to 50 server-side, plan 07); display caps
// (sheet 5, page 20) slice what came back, and see-all offers when
// more came back than the sheet shows.
//
// Results are keyed by the request that produced them (code#7): the
// previous answer is never presented AS current under the new words,
// and a late stale resolution is dropped by the sequence guard. The
// previous settled rows may still PAINT while pending, marked stale
// (dimmed, inert, aria-busy — item 4): stale rows can never be
// activated (arrows/Enter key off the current request only) and the
// polite live region announces only on settle.
import { useEffect, useRef, useState } from "react";
import { useClient, useClientMode } from "@/data/provider";
import { parseSearch } from "@/domain/rules";
import type { SearchResults } from "@/domain/types";

/** HTTP trailing debounce once a session is warm (perf item 3). */
export const SEARCH_HTTP_DEBOUNCE_MS = 120;
/** Kept name for existing imports: the HTTP trailing debounce. */
export const SEARCH_DEBOUNCE_MS = SEARCH_HTTP_DEBOUNCE_MS;

export type SearchOutcome = {
  /** Settled rows for the current request; null while pending/failed/inactive. */
  results: SearchResults | null;
  /** Previous settled rows to paint dimmed while the current request is pending. */
  staleResults: SearchResults | null;
  /** True while `staleResults` paints in place of a settled current answer. */
  stale: boolean;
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
  const mode = useClientMode();
  const [settled, setSettled] = useState<Settled | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const sequenceRef = useRef(0);
  const wasActiveRef = useRef(false);

  const term = parseSearch(query).term;
  const active = enabled && term.trim() !== "";
  const requestKey = JSON.stringify([query, allLanguages]);
  // Query-cache hit (item 2), probed during render: the cached
  // answer paints in the same commit as the keystroke — no debounce
  // wait, no extra render. The probe is a pure Map read; the cache
  // only fills from settled searches, never during render.
  const hit = active ? (client.cachedSearch?.({ q: query, allLanguages }) ?? null) : null;

  useEffect(() => {
    const freshSession = !wasActiveRef.current;
    wasActiveRef.current = active;
    if (!active) {
      return;
    }
    const key = requestKey;

    if (hit !== null) {
      // Already painted from cache above; invalidate any earlier
      // in-flight answer so it can never overwrite the hit.
      sequenceRef.current += 1;
      return () => {
        sequenceRef.current += 1;
      };
    }

    const fire = (): void => {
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
    };

    // SIM path: local index, fire on the microtask (no debounce).
    // HTTP path: leading-edge fire for the first character of a
    // session, trailing debounce after that.
    if (mode === "sim" || freshSession) {
      fire();
      return () => {
        // A response for the previous words must never land after typing moved on.
        sequenceRef.current += 1;
      };
    }
    const timer = setTimeout(fire, SEARCH_HTTP_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      sequenceRef.current += 1;
    };
  }, [client, mode, query, term, allLanguages, enabled, active, requestKey, hit]);

  // While inactive the outcome is empty by derivation, never by an
  // effect resetting state; while the current request has no answer
  // yet the outcome is loading (or failed), with the previous settled
  // rows offered only as marked-stale paint (never as `results`).
  const fromSettled =
    active && settled !== null && settled.key === requestKey ? settled : null;
  const current =
    fromSettled ?? (active && hit !== null ? { key: requestKey, results: hit } : null);
  const failed = active && failedKey === requestKey && current === null;
  const stale = active && current === null && !failed && settled !== null;
  return {
    results: current !== null ? current.results : null,
    staleResults: stale && settled !== null ? settled.results : null,
    stale,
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
