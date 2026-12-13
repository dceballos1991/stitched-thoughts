import { genericOgImage } from "@/features/seo/og-card";
import { OG_CONTENT_TYPE, OG_HEIGHT, OG_WIDTH } from "@/features/seo/og-text";

export const alt = "about stitched thoughts";
export const size = { width: OG_WIDTH, height: OG_HEIGHT };
export const contentType = OG_CONTENT_TYPE;

// The about page carries no thread to quote, so its card is the static
// generic card, like the tag fallback: never personal, never counted.
export default async function Image() {
  return genericOgImage();
}
