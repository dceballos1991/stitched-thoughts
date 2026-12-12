import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo/indexing";

// Crawl policy (SEO-A, S2): crawling stays allowed everywhere —
// including simulator and preview hosts — so crawlers actually
// fetch pages and see their noindex meta (and the proxy's
// X-Robots-Tag). Private surfaces are fenced by that noindex, not
// by disallowing them here: a disallowed URL's noindex is never
// seen. Only the API and the component-kit demos are disallowed.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/kit", "/kit/"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
