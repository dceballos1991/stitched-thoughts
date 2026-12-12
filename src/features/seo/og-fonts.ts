// Serif loading for OG cards (seo-B). Satori takes font buffers, not
// web fonts, and only ttf/otf/woff — so the app's Shippori Mincho is
// fetched once per instance from Google Fonts as TTF and held in
// module cache. The css2 endpoint without a modern browser UA serves
// a single full TTF (no unicode-range splitting), which covers the
// Latin and Japanese glyphs a card may render.
//
// Script gate: Shippori carries Latin, Kana, and Japanese Kanji. Any
// other letter (Hangul, Han under a non-ja thread, Arabic, Hebrew,
// Cyrillic, Greek, Devanagari, Thai, Vietnamese stacked diacritics)
// would render as boxes, so the card falls back to the wordless
// treatment — paper, seam, wordmark — and the words still travel in
// the page's text tags. A failed fetch resolves to no fonts at all:
// Satori's bundled default covers the Latin wordmark, and the gate
// keeps everything else wordless. Never tofu.

import { cacheLife } from "next/cache";

export type OgFont = {
  name: string;
  data: ArrayBuffer;
  weight: 400;
  style: "normal";
};

export const OG_FONT_FAMILY = "Shippori Mincho";

const CSS_URL =
  "https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@400&display=swap";

let cached: Promise<OgFont[] | null> | null = null;

async function loadFontUncached(): Promise<OgFont[] | null> {
  try {
    const css = await fetch(CSS_URL, {
      headers: { "user-agent": "curl/8.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!css.ok) {
      return null;
    }
    const match = /url\((https:[^)]+?\.ttf)\)/.exec(await css.text());
    if (match === null) {
      return null;
    }
    const response = await fetch(match[1], {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      return null;
    }
    const data = await response.arrayBuffer();
    if (data.byteLength === 0) {
      return null;
    }
    return [{ name: OG_FONT_FAMILY, data, weight: 400, style: "normal" }];
  } catch {
    return null;
  }
}

/**
 * The fetch inside the ordinary cache scope: the thread image
 * routes prerender per metadata id under Cache Components, and any
 * uncached IO in that attempt is a hard error — the font must be a
 * cached read like the projection beside it.
 */
async function loadFontCached(): Promise<OgFont[] | null> {
  "use cache";
  const fonts = await loadFontUncached();
  try {
    cacheLife({ revalidate: 86400, expire: 604800 });
  } catch {
    // Outside a Next cache scope (tests): no lifetime to configure.
  }
  return fonts;
}

/** The serif buffer, fetched once per instance; null when unreachable. */
export function loadOgFonts(): Promise<OgFont[] | null> {
  cached ??= loadFontCached().catch(() => null);
  return cached;
}

const RENDERABLE =
  /[\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{N}\p{P}\p{S}\s]/u;
const VIETNAMESE_STACKED = /[Ạ-ỹ]/u;

/**
 * True when every letter in the text is one the serif carries: Latin
 * and Japanese always; Han only for a ja thread (shared Kanji);
 * anything else — or Vietnamese stacked diacritics, which the Latin
 * set lacks — reads wordless.
 */
export function canRenderInSerif(text: string, lang: string): boolean {
  for (const ch of text) {
    if (VIETNAMESE_STACKED.test(ch) || /\p{Extended_Pictographic}/u.test(ch)) {
      return false;
    }
    if (/\p{Script=Han}/u.test(ch)) {
      if (lang !== "ja") {
        return false;
      }
      continue;
    }
    if (/[\p{L}\p{M}]/u.test(ch) && !RENDERABLE.test(ch)) {
      return false;
    }
  }
  return true;
}
