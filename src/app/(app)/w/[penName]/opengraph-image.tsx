import { genericOgImage } from "@/features/seo/og-card";
import { OG_CONTENT_TYPE, OG_HEIGHT, OG_WIDTH } from "@/features/seo/og-text";

export const alt = "stitched thoughts";
export const size = { width: OG_WIDTH, height: OG_HEIGHT };
export const contentType = OG_CONTENT_TYPE;

// The writer fallback is the static generic card (plan S3): the pen
// name from the URL is never read, rendered, or existence-checked
// here, so this route answers identically for every name.
export default async function Image({
  params,
}: {
  params: Promise<{ penName: string }>;
}) {
  await params;
  return genericOgImage();
}
