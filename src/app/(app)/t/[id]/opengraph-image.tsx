import { resolveThreadOgImage } from "@/features/seo/og-card";
import { OG_CONTENT_TYPE, OG_HEIGHT, OG_WIDTH } from "@/features/seo/og-text";

export const alt = "stitched thoughts";
export const size = { width: OG_WIDTH, height: OG_HEIGHT };
export const contentType = OG_CONTENT_TYPE;

// Per-request rendering on purpose: the handler re-reads the share
// projection (cache tag thread:<id>) on every fetch, so a hide
// answers 404 here immediately after the post-commit purge instead
// of serving a prerendered PNG. The content version rides the page
// metadata URL as ?v= (see threadOgImagePath) for unfurler caches.
export default async function Image({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return resolveThreadOgImage(id);
}
