import type { Metadata } from "next";
import { Feed } from "@/features/reading";
import { HomeJsonLd } from "@/features/seo/json-ld";
import { SITE_DESCRIPTION } from "@/lib/seo/indexing";

// Home metadata (SEO-A): the absolute site title (the root template
// would double it), the site description, and the canonical root.
// Robots inherit the root indexing decision (S2).
export const metadata: Metadata = {
  title: { absolute: "stitched thoughts" },
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
};

export default function Home() {
  return (
    <>
      <HomeJsonLd />
      <Feed />
    </>
  );
}
