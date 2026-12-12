import { genericOgImage } from "@/features/seo/og-card";
import { OG_CONTENT_TYPE, OG_HEIGHT, OG_WIDTH } from "@/features/seo/og-text";

export const alt = "stitched thoughts";
export const size = { width: OG_WIDTH, height: OG_HEIGHT };
export const contentType = OG_CONTENT_TYPE;

export default async function Image() {
  return genericOgImage();
}
