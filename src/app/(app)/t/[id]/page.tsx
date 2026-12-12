import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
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
 * noindex title and the client island carries the thread. Social
 * images are the opengraph-image file convention (SEO-B), so this
 * metadata deliberately sets no images.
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

export default function ThreadRoute({ params }: { params: Params }) {
  return (
    <Suspense fallback={null}>
      <ResolvedThread params={params} />
    </Suspense>
  );
}
