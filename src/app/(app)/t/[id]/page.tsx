import { Suspense } from "react";
import type { Metadata } from "next";
import { ThreadJsonLd } from "@/features/seo/json-ld";
import { getPublicShareProjection } from "@/lib/reads/share";
import { ThreadPage } from "./thread-page";

/* The thread's own title is client state, so ThreadPage sets the full
   document title once the thread is ready; this is the title until then. */
export const metadata: Metadata = {
  title: "stitched thoughts",
};

type Params = Promise<{ id: string }>;

async function ResolvedThread({ params }: { params: Params }) {
  const { id } = await params;
  return <ThreadPage id={id} />;
}

/* Structured data from the share projection (seo-B): renders nothing
   when no projection exists (sim mode, hidden, or missing thread). */
async function ThreadJsonLdLoader({ params }: { params: Params }) {
  const { id } = await params;
  const projection = await getPublicShareProjection(id).catch(() => null);
  return <ThreadJsonLd projection={projection} />;
}

export default function ThreadRoute({ params }: { params: Params }) {
  return (
    <Suspense fallback={null}>
      <ThreadJsonLdLoader params={params} />
      <ResolvedThread params={params} />
    </Suspense>
  );
}
