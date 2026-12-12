// Indexing policy for crawlers and unfurlers (SEO-A, plan S1/S2/S4/S5).
//
// One decision drives every robots meta, the sitemap and the
// X-Robots-Tag proxy stamp: the site is indexable only in http mode
// on an allowlisted host (canonical www/apex, loopback for local
// runs — review P2). Simulator mode (no backend env, the demo flag,
// demo.*), *.vercel.app previews and every other host are noindex
// everywhere; their
// robots.txt still allows crawling so the noindex is seen, and the
// sitemap returns no URLs. The canonical host is www (S1): the apex
// 308s there, and metadataBase always points at it, so a local or
// preview http run still declares canonical production URLs while
// its own pages stay noindex through the preview rule.
//
// Nothing here may name a writer for anonymous work, carry a hand,
// a count, a rank or a timestamp finer than the UTC day (PRIVACY
// F13/F18). Thread titles and descriptions come from the public
// thread body only: the thread's own title, else its opening words
// — the same label the product itself shows (CONCEPT Q2).
import type { Metadata } from "next";
import { headers } from "next/headers";
import { resolveClientMode, type ClientModeEnv } from "@/data/client-mode";
import { countWords, primaryLanguageSubtag } from "@/domain/rules";
import type { PublicThreadBody } from "@/lib/reads/thread-body";
// The site constants have exactly one literal home (seo-B's
// site.ts, S1); this module re-exports them under the names the
// layout, robots and sitemap already read.
import { SITE_DESCRIPTION, SITE_NAME, SITE_ORIGIN } from "@/features/seo/site";

export { SITE_DESCRIPTION, SITE_NAME };
export const SITE_URL = SITE_ORIGIN;

export type IndexingMode = "index" | "noindex";

/**
 * The one host spelling every gate below compares: lowercased, port
 * stripped (bracketed IPv6 kept whole), one trailing dot removed —
 * so `WWW.stitchedthoughts.com.` and `www.stitchedthoughts.com:443`
 * are the same host the canonicals name (review P5).
 */
export function normalizeHost(host: string): string {
  const trimmed = host.trim().toLowerCase();
  const bare = trimmed.startsWith("[")
    ? (trimmed.slice(1, trimmed.indexOf("]")) || trimmed)
    : (trimmed.split(":")[0] ?? trimmed);
  return bare.endsWith(".") ? bare.slice(0, -1) : bare;
}

export function isPreviewHost(host: string | null | undefined): boolean {
  if (host === null || host === undefined) {
    return false;
  }
  return normalizeHost(host).endsWith(".vercel.app");
}

/**
 * Hosts that may index in http mode (S2): the canonical www host and
 * the apex (which 308s there), plus loopback spellings — a local run
 * is never a public surface, and local verification reads the same
 * indexable pages production serves. Every other http-mode host
 * (staging custom domains, aliases sharing the database env) is
 * noindex (review P2). An absent host (prerender attempts, tests)
 * indexes: real HTTP requests always carry one, and canonicals
 * still resolve to www.
 */
const INDEXABLE_HOSTS = new Set([
  "www.stitchedthoughts.com",
  "stitchedthoughts.com",
  "localhost",
  "127.0.0.1",
  "::1",
]);

export function resolveIndexing(
  env: ClientModeEnv,
  host?: string | null,
): IndexingMode {
  if (resolveClientMode(env, host) === "sim") {
    return "noindex";
  }
  if (host === null || host === undefined || host.trim() === "") {
    return "index";
  }
  return INDEXABLE_HOSTS.has(normalizeHost(host)) ? "index" : "noindex";
}

/** Robots meta for a private or otherwise never-indexed surface. */
export const NOINDEX_ROBOTS: NonNullable<Metadata["robots"]> = {
  index: false,
  follow: false,
  googleBot: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    noimageindex: true,
  },
};

/** Robots meta for a live public page. */
export const INDEX_ROBOTS: NonNullable<Metadata["robots"]> = {
  index: true,
  follow: true,
  googleBot: { index: true, follow: true, noarchive: true },
};

export function robotsFor(
  mode: IndexingMode,
  surface: "public" | "private",
): NonNullable<Metadata["robots"]> {
  if (surface === "private" || mode === "noindex") {
    return NOINDEX_ROBOTS;
  }
  return INDEX_ROBOTS;
}

/**
 * og:locale for a thread language primary subtag (S5: no hreflang
 * between threads — one thread is one text in one language at one
 * URL). "und" and unknown codes omit the tag.
 */
const LOCALES: Record<string, string> = {
  en: "en_US",
  es: "es_ES",
  fr: "fr_FR",
  pt: "pt_PT",
  de: "de_DE",
  it: "it_IT",
  nl: "nl_NL",
  ca: "ca_ES",
  zh: "zh_CN",
  ja: "ja_JP",
  ko: "ko_KR",
  ru: "ru_RU",
  el: "el_GR",
  ar: "ar_SA",
  he: "he_IL",
  hi: "hi_IN",
  th: "th_TH",
  pl: "pl_PL",
  tr: "tr_TR",
  uk: "uk_UA",
  vi: "vi_VN",
  id: "id_ID",
  sv: "sv_SE",
  cs: "cs_CZ",
};

export function localeForLang(lang: string): string | undefined {
  const primary = primaryLanguageSubtag(lang);
  return LOCALES[primary];
}

/** The lang attribute for thread content; undetermined omits it. */
export function langAttr(lang: string): string | undefined {
  const primary = primaryLanguageSubtag(lang);
  return primary === "" || primary === "und" ? undefined : primary;
}

function countedWords(text: string, maxWords: number): { text: string; hasMore: boolean } {
  if (maxWords <= 0) {
    return { text: "", hasMore: countWords(text) > 0 };
  }
  let counted = 0;
  for (const match of text.matchAll(/\S+/gu)) {
    if (!/[\p{L}\p{N}]/u.test(match[0])) {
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

/** The slice of a thread the label rule reads (body or hub row). */
export type ThreadLabelSource = {
  title: string | null;
  stitches: { text: string }[];
};

/**
 * A thread's display label over the public body: its title, else the
 * opening's first six counted words (mirrors the reading label).
 */
export function threadBodyLabel(body: ThreadLabelSource): string {
  if (body.title !== null && body.title !== "") {
    return body.title;
  }
  const opening = body.stitches[0];
  if (opening === undefined) {
    return "";
  }
  const { text, hasMore } = countedWords(opening.text.trim(), 6);
  return hasMore ? `${text}...` : text;
}

/**
 * Meta description for a thread page: the opening words, folded and
 * cut at a word boundary near 155 characters. The opening is already
 * the public label when a thread has no title; no byline, hand or
 * count ever joins it, so an anonymous opening names nobody.
 */
export function threadBodyDescription(body: PublicThreadBody): string {
  const opening = body.stitches[0];
  if (opening === undefined) {
    return "a thread on stitched thoughts.";
  }
  const folded = opening.text.replace(/\s+/gu, " ").trim();
  if (folded.length <= 155) {
    return folded;
  }
  const cut = folded.slice(0, 155);
  const boundary = cut.lastIndexOf(" ");
  const trimmed = (boundary > 75 ? cut.slice(0, boundary) : cut).trim();
  return `${trimmed}...`;
}

/**
 * The indexing mode for the current request: host and env read
 * per request (the same inputs the root layout's mode decision
 * reads). Outside a request scope (prerender attempts in tests)
 * the host reads as absent and env alone decides.
 */
export async function resolveRequestIndexing(): Promise<{
  mode: IndexingMode;
  host: string | null;
}> {
  let host: string | null = null;
  try {
    host = (await headers()).get("host");
  } catch {
    host = null;
  }
  const mode = resolveIndexing(
    {
      DATABASE_URL: process.env.DATABASE_URL,
      NEXT_PUBLIC_ENABLE_SIM: process.env.NEXT_PUBLIC_ENABLE_SIM,
    },
    host,
  );
  return { mode, host };
}

/** UTC day precision only (YYYY-MM-DD); never a minute instant. */
export function dayOf(iso: string): string {
  return iso.slice(0, 10);
}
