// The one home for the site's public constants (seo plan S1): www
// is the host every absolute URL (metadataBase, canonicals, JSON-LD,
// OG images) resolves against — the apex 308s here at the platform
// edge. `src/lib/seo/indexing.ts` re-exports these under its
// historical names (SITE_URL/SITE_NAME/SITE_DESCRIPTION) so robots,
// sitemap and the layout read the same literals, never copies.
export const SITE_ORIGIN = "https://www.stitchedthoughts.com";
export const SITE_NAME = "stitched thoughts";
export const SITE_DESCRIPTION = "a few words a day, stitched together.";
