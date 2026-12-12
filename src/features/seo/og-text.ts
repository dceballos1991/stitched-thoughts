// Pure text shaping for social cards and structured data (seo-B).
//
// Everything here derives from a thread's title and opening words
// only — never a pen name, hand mark, count, or timestamp (plan S3,
// docs/PRIVACY.md F13). The server loader in src/lib/reads/share.ts
// decides what is visible; these helpers only cut and join text that
// has already passed that gate.

import { createHash } from "node:crypto";
import { countWords } from "@/domain/rules";

/** The shared card size every unfurler reads best at 1200×630. */
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const OG_CONTENT_TYPE = "image/png";

/**
 * Cache lifetime on the static fallback card (D-42): unfurler caches
 * key by URL for days, so the versioned URL (?v=) carries freshness
 * and this bounds same-URL reuse. Never immutable. Thread cards do
 * NOT use this: a thread can be hidden, and a shared cache must
 * never keep serving its card at the old URL (review P3) — they
 * answer `private, no-store` below.
 */
export const OG_CACHE_CONTROL = "public, max-age=3600";

/** Thread cards: never stored by shared caches (review P3, within D-42's ≤3600 cap). */
export const THREAD_OG_CACHE_CONTROL = "private, no-store";

function hasLetterOrDigit(token: string): boolean {
  return /[\p{L}\p{N}]/u.test(token);
}

/** Cut text after `maxWords` counted words, keeping original spacing. */
export function firstCountedWords(
  text: string,
  maxWords: number,
): { text: string; hasMore: boolean } {
  if (maxWords <= 0) {
    return { text: "", hasMore: countWords(text) > 0 };
  }
  let counted = 0;
  for (const match of text.matchAll(/\S+/gu)) {
    if (!hasLetterOrDigit(match[0])) {
      continue;
    }
    counted += 1;
    if (counted === maxWords) {
      const end = (match.index ?? 0) + match[0].length;
      return { text: text.slice(0, end), hasMore: countWords(text) > maxWords };
    }
  }
  return { text, hasMore: false };
}

function foldSpaces(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/**
 * The words a card or headline may show: the thread title when the
 * opener set one, else the opening's first six counted words with an
 * ellipsis when more follow (mirrors the reading label exactly).
 */
export function threadHeadline(title: string | null, openingText: string): string {
  if (title !== null && title.trim() !== "") {
    return foldSpaces(title);
  }
  const { text, hasMore } = firstCountedWords(openingText.trim(), 6);
  const folded = foldSpaces(text);
  return hasMore ? `${folded.replace(/[.!?,;:]+$/u, "")}...` : folded;
}

/** The excerpt a card description or JSON-LD text field may carry: twenty counted opening words. */
export function threadExcerpt(openingText: string): string {
  const { text, hasMore } = firstCountedWords(openingText.trim(), 20);
  const folded = foldSpaces(text);
  return hasMore ? `${folded.replace(/[.!?,;:]+$/u, "")}...` : folded;
}

/**
 * The content version carried by a thread's ?v= image URL. Any
 * hide, title-visible change, or new visible stitch changes it, so a
 * hidden opening is never served from an unfurler's cache under the
 * old URL. Hash input only — never rendered anywhere else.
 */
export function shareVersion(input: {
  threadId: string;
  title: string | null;
  openingText: string;
  visibleStitchIds: readonly string[];
}): string {
  const hash = createHash("sha256");
  hash.update(`thread:${input.threadId}\n`);
  hash.update(`title:${input.title ?? ""}\n`);
  hash.update(`opening:${input.openingText}\n`);
  hash.update(`stitches:${[...input.visibleStitchIds].sort().join(",")}`);
  return hash.digest("hex").slice(0, 32);
}

/**
 * Next serves dynamic-segment image routes at a hashed path
 * (/t/<id>/opengraph-image-<routeHash> — see the build table); the
 * hash is derived from the route pattern and stable across builds.
 * Verify against `next build` output if the segment ever moves.
 */
export const THREAD_OG_ROUTE_HASH = "1vhq0h";

/**
 * A thread's versioned image paths for explicit metadata: the
 * content version rides as ?v= so any visible change — above all a
 * hide — mints a new URL and unfurler caches never serve the old
 * image (plan S3). Prefer these over the bare file-convention URL.
 */
export function threadOgImagePath(threadId: string, version: string): string {
  return `/t/${threadId}/opengraph-image-${THREAD_OG_ROUTE_HASH}?v=${version}`;
}

export function threadTwitterImagePath(threadId: string, version: string): string {
  return `/t/${threadId}/twitter-image-${THREAD_OG_ROUTE_HASH}?v=${version}`;
}
