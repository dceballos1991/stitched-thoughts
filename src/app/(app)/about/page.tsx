import type { Metadata } from "next";
import { AboutPage } from "@/features/about";

// About page (direction B): a static, server-rendered walkthrough.
// No session, no client data — the two interactive pieces (the stitch
// lift and the strand map) run over fixed demo threads, so the route
// prerenders cleanly and stays fast signed in or out. Metadata follows
// the privacy-page pattern, with its own og image in this segment.
export const metadata: Metadata = {
  title: "about",
  description:
    "how stitched thoughts works. a small spool of words each day, threads written by many hands in turn, and a quiet page to write in.",
  alternates: { canonical: "/about" },
  openGraph: {
    type: "website",
    siteName: "stitched thoughts",
    locale: "en_US",
    url: "/about",
    title: "about stitched thoughts.",
    description: "a writing practice disguised as a timeline. a few words a day, stitched together.",
  },
  twitter: {
    card: "summary_large_image",
    title: "about stitched thoughts.",
    description: "a writing practice disguised as a timeline. a few words a day, stitched together.",
  },
};

export default function About() {
  return <AboutPage />;
}
