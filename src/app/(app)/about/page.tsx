import type { Metadata } from "next";
import { AboutLetter } from "@/features/about";
import { SITE_DESCRIPTION, SITE_NAME, SITE_ORIGIN } from "@/features/seo/site";

// About (direction A, letter from the makers). Static and signed-out
// readable: no DB, no session, no client JS of its own — the margin
// plants and signature are small client islands. Metadata follows
// the legal pages; the OG image is the static generic card.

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

// Static WebPage graph for the about letter: the site itself and
// this page. No author (the letter is signed by the makers as a
// house, not a person), no dates, no counts.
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
