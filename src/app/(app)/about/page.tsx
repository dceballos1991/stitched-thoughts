import type { Metadata } from "next";
import { AboutLetter } from "@/features/about";
import { SITE_DESCRIPTION, SITE_NAME, SITE_ORIGIN } from "@/features/seo/site";

// About (final copy): foxdi3's own plain words, type only. Static
// and signed-out readable: no DB, no session; the one client island
// is the home compose entry at the foot. Metadata follows the
// legal pages; the OG image is the static generic card.

export const metadata: Metadata = {
  title: "about",
  description: "why stitched thoughts exists, and how writing together works here.",
  alternates: { canonical: "/about" },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: "about stitched thoughts.",
    description: "why stitched thoughts exists, and how writing together works here.",
    url: "/about",
  },
  twitter: {
    card: "summary_large_image",
    title: "about stitched thoughts.",
    description: "why stitched thoughts exists, and how writing together works here.",
  },
};

// Static WebPage graph for the about page: the site itself and
// this page. No dates, no counts.
const ABOUT_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_ORIGIN}/#website`,
      name: SITE_NAME,
      url: `${SITE_ORIGIN}/`,
      description: SITE_DESCRIPTION,
    },
    {
      "@type": "WebPage",
      "@id": `${SITE_ORIGIN}/about#webpage`,
      url: `${SITE_ORIGIN}/about`,
      name: "about stitched thoughts.",
      description: "why stitched thoughts exists, and how writing together works here.",
      isPartOf: { "@id": `${SITE_ORIGIN}/#website` },
    },
  ],
};

export default function AboutPage() {
  return (
    <>
      <script type="application/ld+json">{JSON.stringify(ABOUT_JSON_LD)}</script>
      <AboutLetter />
    </>
  );
}
