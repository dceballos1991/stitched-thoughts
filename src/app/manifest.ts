import type { MetadataRoute } from "next";
import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo/indexing";

// Minimal web manifest (SEO-A): identity and icons only. start_url
// is the public home — never /me or search, which are private
// surfaces. Theme and background mirror the layout viewport pair:
// light paper #f5f3ec and ink #1c1b18 (tokens-ok: these hex values
// are the manifest's own, duplicating --st-paper by necessity of
// the format; the viewport export owns the same pair).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_NAME,
    short_name: "stitched",
    description: SITE_DESCRIPTION,
    start_url: "/",
    display: "minimal-ui",
    background_color: "#f5f3ec", // tokens-ok
    theme_color: "#f5f3ec", // tokens-ok
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
      { src: "/favicon.ico", sizes: "any", type: "image/x-icon" },
    ],
  };
}
