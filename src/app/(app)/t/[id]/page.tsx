import { Suspense } from "react";
import { ThreadPage } from "./thread-page";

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
