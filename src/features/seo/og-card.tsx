// The typographic social card (seo-B, plan S3): paper, a hairline
// seam with one neutral knot, the thread's title or opening words in
// serif, and the wordmark. Nothing else — no pen names, hand marks,
// counts, dates, thread colours, or the seal (plan S3; the client
// share slips keep their own labelled treatment and are not copied
// here). Heading text stays inside x 288–912 so a square centre crop
// keeps every word.
//
// Styles live in named consts (palette values come from
// og-palette.ts); Satori needs flex containers throughout.

import type { CSSProperties, ReactElement } from "react";
import { ImageResponse } from "next/og";
import {
  OG_CACHE_CONTROL,
  OG_HEIGHT,
  OG_WIDTH,
  THREAD_OG_CACHE_CONTROL,
  threadHeadline,
} from "./og-text";
import {
  OG_FONT_FAMILY,
  canRenderInSerif,
  loadOgFonts,
  type OgFont,
} from "./og-fonts";
import { OG_INK, OG_INK_SOFT, OG_PAPER, OG_RULE_STRONG } from "./og-palette";
import { resolveRequestIndexing } from "@/lib/seo/indexing";

const rootStyle: CSSProperties = {
  width: "100%",
  height: "100%",
  display: "flex",
  flexDirection: "row",
  alignItems: "stretch",
  backgroundColor: OG_PAPER,
  padding: "84px 288px",
};

const seamStyle: CSSProperties = {
  width: 2,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  backgroundColor: OG_RULE_STRONG,
  marginRight: 34,
};

const knotStyle: CSSProperties = {
  width: 13,
  height: 13,
  borderRadius: 7,
  backgroundColor: OG_INK,
  marginTop: 6,
};

const textStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  flexGrow: 1,
};

const footerRuleStyle: CSSProperties = {
  width: 56,
  height: 1,
  backgroundColor: OG_RULE_STRONG,
  marginTop: 44,
  marginBottom: 18,
};

const wordmarkStyle: CSSProperties = {
  fontFamily: OG_FONT_FAMILY,
  fontSize: 29,
  lineHeight: 1.3,
  color: OG_INK_SOFT,
};

function headingStyle(size: number): CSSProperties {
  return {
    fontFamily: OG_FONT_FAMILY,
    fontSize: size,
    lineHeight: 1.28,
    color: OG_INK,
    display: "flex",
  };
}

function headingSize(text: string): number {
  if (text.length <= 18) return 76;
  if (text.length <= 36) return 62;
  if (text.length <= 64) return 50;
  return 42;
}

function Card({
  heading,
  showWordmark,
}: {
  heading: string | null;
  showWordmark: boolean;
}): ReactElement {
  return (
    <div style={rootStyle}>
      <div style={seamStyle}>
        <div style={knotStyle} />
      </div>
      <div style={textStyle}>
        {heading !== null ? (
          <div style={headingStyle(headingSize(heading))}>{heading}</div>
        ) : null}
        {showWordmark ? (
          <div style={footerRuleStyle} />
        ) : null}
        {showWordmark ? (
          <div style={wordmarkStyle}>stitched thoughts</div>
        ) : null}
      </div>
    </div>
  );
}

function toResponse(
  element: ReactElement,
  fonts: OgFont[] | null,
  cacheControl: string,
): ImageResponse {
  return new ImageResponse(element, {
    width: OG_WIDTH,
    height: OG_HEIGHT,
    fonts: fonts ?? undefined,
    headers: { "Cache-Control": cacheControl },
  });
}

/**
 * A thread's card from its share projection fields. When the serif
 * cannot carry the words (unsupported script, or the font fetch
 * failed), the card renders wordless — paper, seam, wordmark —
 * never placeholder boxes.
 */
export async function threadOgImage(input: {
  title: string | null;
  openingText: string;
  lang: string;
}): Promise<ImageResponse> {
  const headline = threadHeadline(input.title, input.openingText);
  const fonts = await loadOgFonts();
  const worded =
    headline !== "" &&
    fonts !== null &&
    canRenderInSerif(headline, input.lang);
  return toResponse(
    <Card heading={worded ? headline : null} showWordmark />,
    fonts,
    THREAD_OG_CACHE_CONTROL,
  );
}

/** The static fallback card (root, writer, tag): wordmark only, no data read. */
export async function genericOgImage(): Promise<ImageResponse> {
  const fonts = await loadOgFonts();
  // The wordmark alone is the heading here; it renders in the serif
  // when loaded and in Satori's bundled Latin font otherwise.
  return toResponse(
    <Card heading="stitched thoughts" showWordmark={false} />,
    fonts,
    OG_CACHE_CONTROL,
  );
}

/**
 * The thread route core: load the projection and render its card,
 * or 404. Runs per request (the routes are dynamic): a hide answers
 * 404 here as soon as the thread:<id> cache tag is purged, and the
 * ?v= content version on the metadata URL is what keeps unfurler
 * caches from holding the old image (plan S3). Mode-gated like the
 * metadata path (review P4): a sim-forced deployment that happens
 * to share a database env never serves real cards.
 */
export async function resolveThreadOgImage(
  threadId: string,
): Promise<ImageResponse | Response> {
  const { mode } = await resolveRequestIndexing();
  if (mode === "noindex") {
    return ogNotFoundResponse();
  }
  const { getPublicShareProjection } = await import("@/lib/reads/share");
  let projection: Awaited<ReturnType<typeof getPublicShareProjection>> = null;
  try {
    projection = await getPublicShareProjection(threadId);
  } catch {
    projection = null;
  }
  if (projection === null) {
    return ogNotFoundResponse();
  }
  return threadOgImage(projection);
}

/** The 404 a missing or hidden thread's image answers with (plan S3). */
export function ogNotFoundResponse(): Response {
  return new Response("this thread isn't here.", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
