import { genericOgImage } from "@/features/seo/og-card";
import { OG_CONTENT_TYPE, OG_HEIGHT, OG_WIDTH } from "@/features/seo/og-text";

export const alt = "stitched thoughts";
export const size = { width: OG_WIDTH, height: OG_HEIGHT };
export const contentType = OG_CONTENT_TYPE;

// The tag fallback is the static generic card (plan S3): the tag
// from the URL is never read or rendered here. The tag hub page
// itself is the routes package's route (plan S6).
export default async function Image({
  params,
}: {
  params: Promise<{ tag: string }>;
}) {
  await params;
  return genericOgImage();
}
