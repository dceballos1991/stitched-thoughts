import type { MetadataRoute } from "next";
import {
  getIndexableTags,
  getSitemapThreads,
  getSitemapWriters,
} from "@/lib/reads/seo";
import { resolveRequestIndexing, SITE_URL } from "@/lib/seo/indexing";

// Sitemap (SEO-A, S2/S4): http mode only, on the canonical www host.
// Simulator and preview modes return no URLs at all, so fake seed
// writers and threads can never enter an index. Entries are
// knotted visible threads (lastmod = the knot day, date only —
// never open-thread activity, never a minute instant) and writers
// with at least one visible named stitch, plus tag hubs carrying
// at least three knotted threads (S6). No lastmod is invented for
// the static pages or writers.
//
// Dynamic per request by design: the mode decision reads the host,
// and a cached sitemap would re-advertise hidden or deleted URLs
// until its cache expired. The loaders are bounded (SITEMAP_LIMIT)
// and index-backed; revisit generateSitemaps() near that count.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { mode } = await resolveRequestIndexing();
  if (mode === "noindex") {
    return [];
  }
  let threads: Awaited<ReturnType<typeof getSitemapThreads>>;
  let writers: string[];
  let tags: string[];
  try {
    [threads, writers, tags] = await Promise.all([
      getSitemapThreads(),
      getSitemapWriters(),
      getIndexableTags(),
    ]);
  } catch {
    // A database failure must fail closed: an empty sitemap, never
    // a 500 that a crawler treats as a fetch error worth retrying
    // against stale assumptions.
    return [];
  }
  const base = SITE_URL;
  return [
    { url: `${base}/`, priority: 1 },
    { url: `${base}/privacy`, priority: 0.5 },
    { url: `${base}/safety`, priority: 0.5 },
    { url: `${base}/terms`, priority: 0.5 },
    { url: `${base}/about`, priority: 0.5 },
    ...threads.map((thread) => ({
      url: `${base}/t/${thread.id}`,
      lastModified: thread.knottedDay,
      priority: 0.8,
    })),
    ...writers.map((penName) => ({
      url: `${base}/w/${encodeURIComponent(penName)}`,
      priority: 0.5,
    })),
    ...tags.map((tag) => ({
      url: `${base}/tag/${encodeURIComponent(tag)}`,
      priority: 0.5,
    })),
  ];
}
