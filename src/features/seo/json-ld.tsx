// Structured data (seo-B, plan S8): WebSite + Organization on the
// home page; a thread as CreativeWork/DiscussionForumPosting with a
// headline and a text excerpt only. An author appears solely when
// the opening stitch was signed named — a Person linking to that
// writer's profile — and never for anonymous openings, never per
// stitch, never with counts. Dates stay at day precision. There is
// deliberately no SearchAction (plan S5): search words never become
// a public URL surface.

import type { ReactElement } from "react";
import { SITE_ORIGIN } from "./site";
import { threadExcerpt, threadHeadline } from "./og-text";

/** The fields of the server share projection a thread block may read. */
export type ShareProjectionLike = {
  id: string;
  title: string | null;
  lang: string;
  openingText: string;
  openingSignature: "named" | "anonymous";
  openingPenName: string | null;
  openingDay: string;
};

const SITE_NAME = "stitched thoughts";
const SITE_DESCRIPTION = "a few words a day, stitched together.";

/** Home graph: the site itself and its publisher. No SearchAction, ever. */
export function homeJsonLd(origin: string = SITE_ORIGIN): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${origin}/#website`,
        name: SITE_NAME,
        url: `${origin}/`,
        description: SITE_DESCRIPTION,
      },
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: SITE_NAME,
        url: `${origin}/`,
      },
    ],
  };
}

/**
 * Thread block from a projection. Returns null without one (sim
 * mode, hidden, missing) so the component renders nothing. The
 * author gate is the opening signature itself: named openings carry
 * their writer's profile URL; anonymous openings carry no author.
 */
export function threadJsonLd(
  projection: ShareProjectionLike | null,
  origin: string = SITE_ORIGIN,
): Record<string, unknown> | null {
  if (projection === null) {
    return null;
  }
  const headline = threadHeadline(projection.title, projection.openingText);
  if (headline === "") {
    return null;
  }
  const block: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": ["CreativeWork", "DiscussionForumPosting"],
    headline,
    text: threadExcerpt(projection.openingText),
    url: `${origin}/t/${projection.id}`,
    inLanguage: projection.lang === "" || projection.lang === "und"
      ? undefined
      : projection.lang,
    datePublished: projection.openingDay,
  };
  if (
    projection.openingSignature === "named" &&
    projection.openingPenName !== null &&
    projection.openingPenName !== ""
  ) {
    block.author = {
      "@type": "Person",
      name: projection.openingPenName,
      url: `${origin}/w/${encodeURIComponent(projection.openingPenName)}`,
    };
  }
  return block;
}

function JsonLdScript({ data }: { data: Record<string, unknown> }): ReactElement {
  // "<" escaped so stitch text can never close the script element.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return <script type="application/ld+json">{json}</script>;
}

/** Rendered once on the home page (mount owned with the routes package). */
export function HomeJsonLd(): ReactElement {
  return <JsonLdScript data={homeJsonLd()} />;
}

/** Rendered on a thread page when a projection exists; nothing otherwise. */
export function ThreadJsonLd({
  projection,
}: {
  projection: ShareProjectionLike | null;
}): ReactElement | null {
  const data = threadJsonLd(projection);
  return data === null ? null : <JsonLdScript data={data} />;
}
