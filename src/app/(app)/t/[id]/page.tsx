import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ThreadJsonLd } from "@/features/seo/json-ld";
import { ogLocale } from "@/features/seo/locale";
import {
  OG_CONTENT_TYPE,
  OG_HEIGHT,
  OG_WIDTH,
  threadExcerpt,
  threadHeadline,
  threadOgImagePath,
  threadTwitterImagePath,
} from "@/features/seo/og-text";
import { getPublicShareProjection } from "@/lib/reads/share";
import { DelayedThreadShell } from "@/features/reading/shells";
import { ThreadPage } from "./thread-page";
import { getThreadOverlay } from "@/lib/reads/overlay";
import { signedOutViewer } from "@/lib/reads/serialize";
import { getPublicThreadBody } from "@/lib/reads/thread-body";
import {
  INDEX_ROBOTS,
  localeForLang,
  NOINDEX_ROBOTS,
  resolveRequestIndexing,
  threadBodyDescription,
  threadBodyLabel,
} from "@/lib/seo/indexing";

type Params = Promise<{ id: string }>;

const GENERIC_NOINDEX: Metadata = {
  title: { absolute: "stitched thoughts" },
  robots: NOINDEX_ROBOTS,
};

/**
 * Thread metadata (SEO-A, P0-1/P0-2): in http mode the title and
 * description come from the viewer-independent cached body — the
 * thread's own title or opening words, never a byline for an
 * anonymous opening, never a hand, count or timestamp. A missing
 * or hidden thread (hidden opening included, via the body loader)
 * is a real 404 before any HTML streams. Simulator and preview
 * modes never touch the database here: they return the generic
 * noindex title and the client island carries the thread.
 *
 * Social fields come from the share projection (SEO-B): headline,
 * excerpt, locale and the versioned (?v=) image paths, so unfurler
 * caches key on content and a hide mints a new URL. The projection
 * withholds an opening still inside its first minute, so when it
 * resolves null for a body-visible thread (that window, or a read
 * hiccup) the body-derived label/description/locale below carry the
 * head and the file-convention image applies unversioned.
 */
export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { mode } = await resolveRequestIndexing();
  if (mode === "noindex") {
    return GENERIC_NOINDEX;
  }
  const { id } = await params;
  let body: Awaited<ReturnType<typeof getPublicThreadBody>>;
  try {
    body = await getPublicThreadBody(id);
  } catch {
    return GENERIC_NOINDEX;
  }
  if (body === null) {
    notFound();
  }
  const projection = await getPublicShareProjection(id).catch(() => null);
  if (projection !== null) {
    const headline = threadHeadline(projection.title, projection.openingText);
    const description = threadExcerpt(projection.openingText);
    const locale = ogLocale(projection.lang);
    const title = headline === "" ? undefined : headline;
    return {
      title,
      description,
      alternates: { canonical: `/t/${id}` },
      robots: INDEX_ROBOTS,
      openGraph: {
        type: "website",
        url: `/t/${id}`,
        title,
        description,
        ...(locale === undefined ? {} : { locale }),
        images: [
          {
            url: threadOgImagePath(id, projection.version),
            width: OG_WIDTH,
            height: OG_HEIGHT,
            type: OG_CONTENT_TYPE,
            alt: headline,
          },
        ],
      },
      twitter: {
        card: "summary_large_image",
        title,
        description,
        images: [
          {
            url: threadTwitterImagePath(id, projection.version),
            width: OG_WIDTH,
            height: OG_HEIGHT,
            type: OG_CONTENT_TYPE,
            alt: headline,
          },
        ],
      },
    };
  }
  const label = threadBodyLabel(body);
  const description = threadBodyDescription(body);
  const locale = localeForLang(body.lang);
  return {
    title: label === "" ? undefined : label,
    description,
    alternates: { canonical: `/t/${id}` },
    robots: INDEX_ROBOTS,
    openGraph: {
      type: "website",
      url: `/t/${id}`,
      title: label === "" ? undefined : label,
      description,
      ...(locale === undefined ? {} : { locale }),
    },
    twitter: {
      card: "summary_large_image",
      title: label === "" ? undefined : label,
      description,
    },
  };
}

async function ResolvedThread({ params }: { params: Params }) {
  const { id } = await params;
  const { mode } = await resolveRequestIndexing();
  if (mode === "noindex") {
    return <ThreadPage id={id} />;
  }
  let body: Awaited<ReturnType<typeof getPublicThreadBody>>;
  try {
    body = await getPublicThreadBody(id);
  } catch {
    // A read failure falls back to the client island's own loading
    // and error states rather than blanking the page server-side.
    return <ThreadPage id={id} />;
  }
  if (body === null) {
    notFound();
  }
  let initialThread: Awaited<ReturnType<typeof getThreadOverlay>>;
  try {
    // Signed-out overlay: viewer-independent, no definer calls, so
    // the seeded first paint is exactly the cached public body.
    initialThread = await getThreadOverlay(signedOutViewer(), body);
  } catch {
    return <ThreadPage id={id} />;
  }
  return <ThreadPage id={id} initialThread={initialThread} />;
}

/* Structured data from the share projection (seo-B): renders nothing
   when no projection exists (sim mode, hidden, or missing thread).
   Mode-gated like generateMetadata (review P4): a sim-forced
   deployment sharing a database env must not render real structured
   data into its fake-catalog pages. */
async function ThreadJsonLdLoader({ params }: { params: Params }) {
  const { mode } = await resolveRequestIndexing();
  if (mode === "noindex") {
    return <ThreadJsonLd projection={null} />;
  }
  const { id } = await params;
  const projection = await getPublicShareProjection(id).catch(() => null);
  return <ThreadJsonLd projection={projection} />;
}

export default function ThreadRoute({ params }: { params: Params }) {
  return (
    /* Delayed shell (w5-perf): a prefetched navigation commits straight
       to content; the grey shell stands only past 150 ms of waiting. */
    <Suspense fallback={<DelayedThreadShell />}>
      <ThreadJsonLdLoader params={params} />
      <ResolvedThread params={params} />
    </Suspense>
  );
}
