import { Suspense } from "react";
import type { Metadata } from "next";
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

export default function ThreadRoute({ params }: { params: Params }) {
  return (
    <Suspense fallback={null}>
      <ResolvedThread params={params} />
    </Suspense>
  );
}
