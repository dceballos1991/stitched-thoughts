import { Suspense, type ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { headers } from "next/headers";
import { Geist_Mono, Shippori_Mincho } from "next/font/google";
import "./globals.css";
import { resolveClientMode } from "@/data/client-mode";
import {
  robotsFor,
  resolveRequestIndexing,
  SITE_DESCRIPTION,
  SITE_NAME,
} from "@/lib/seo/indexing";
import { SITE_ORIGIN } from "@/features/seo/site";
import { RootShell } from "@/features/reading/shells";
import { Providers } from "./providers";

/* preload stays off (perf#1): Shippori generates hundreds of unicode-range
   slices; preloading fetched every file on every cold visit. Slices now load
   on demand for the glyphs actually rendered, and only the 400 weight the
   serif text uses is generated. Subsets stay latin + latin-ext: next/font
   google offers no "japanese" subset for Shippori Mincho (its font data
   lists latin/latin-ext only), so Japanese threads still paint kanji/kana
   from the system serif fallback in tokens.css — closing that needs
   self-hosted font files via next/font/local, a founder asset task
   recorded in docs/backend/build-notes.md (seo-c deviation, quality Q8).
   Scripts neither font covers (Arabic, Hebrew, Devanagari, Thai, …) use
   the same system stacks. display swap (not optional): a slow slice
   still swaps in when it lands. */
const mono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
  display: "swap",
});
const serif = Shippori_Mincho({
  variable: "--font-shippori",
  subsets: ["latin", "latin-ext"],
  weight: ["400"],
  preload: false,
  display: "swap",
});

/**
 * Site-wide metadata (SEO-A, S1/S2): canonical host www, one title
 * template for every child segment, and the indexing decision —
 * indexable only in http mode off a preview host; simulator mode
 * and previews are noindex everywhere (the proxy stamps the same
 * decision as X-Robots-Tag). No images here: the opengraph-image
 * file conventions own them (SEO-B). Child titles are bare
 * segments so the template applies exactly once.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { mode } = await resolveRequestIndexing();
  return {
    metadataBase: new URL(SITE_ORIGIN),
    title: { default: SITE_NAME, template: "%s · stitched thoughts" },
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    robots: robotsFor(mode, "public"),
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      url: "/",
    },
    twitter: { card: "summary_large_image" },
  };
}

/* Theme colours are sRGB conversions of the --st-paper tokens
   (tokens.css), hex only because the viewport API takes no oklch:
   light oklch(0.962 0.011 88) -> #f5f2ea; dark oklch(0.2 0.008 85)
   -> #181612. Change the token and this pair together (seo-c, Q6). */
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f2ea" },
    { media: "(prefers-color-scheme: dark)", color: "#181612" },
  ],
  // Lets env(safe-area-inset-*) report the home-indicator band, so
  // sheets, the stitch dock and toasts can sit clear of it (pb-safe-*).
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${mono.variable} ${serif.variable}`}>
      <body>
        <Suspense fallback={<RootShell />}>
          <ModeProviders>{children}</ModeProviders>
        </Suspense>
      </body>
    </html>
  );
}

/**
 * The server decides the client mode per request (14b binding A):
 * DATABASE_URL configured -> the real HTTP client, always; no
 * backend env (or the demo flag/host) -> the simulator. Reading
 * headers keeps this decision per-request rather than baked at
 * build time, so `next start` with env set still flips to http.
 * Inside Suspense so prerendering streams a fallback instead of
 * blocking on the per-request read (Cache Components).
 */
async function ModeProviders({ children }: { children: ReactNode }) {
  await connection();
  const requestHeaders = await headers();
  const host = requestHeaders.get("host");
  const mode = resolveClientMode(
    {
      DATABASE_URL: process.env.DATABASE_URL,
      NEXT_PUBLIC_ENABLE_SIM: process.env.NEXT_PUBLIC_ENABLE_SIM,
    },
    host,
  );
  // W13: the visitor's country for the claim-screen weekly
  // default, read here in the same per-request hole (never a
  // route-level dynamic). Vercel stamps it on every request;
  // absent off-Vercel (local/sim) the dialog falls back to the
  // browser timezone. Raw code only — no IP ever reaches here.
  const signupCountry = requestHeaders.get("x-vercel-ip-country");
  return (
    <Providers mode={mode} signupCountry={signupCountry}>
      {children}
    </Providers>
  );
}
