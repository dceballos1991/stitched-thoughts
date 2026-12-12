import { Suspense } from "react";
import type { Metadata } from "next";
import { ProfilePage } from "@/features/people/profile";

type Params = Promise<{ penName: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { penName } = await params;
  let decoded = penName;
  try {
    decoded = decodeURIComponent(penName);
  } catch {
    decoded = penName;
  }
  return { title: `${decoded} · stitched thoughts` };
}

async function ResolvedProfile({ params }: { params: Params }) {
  const { penName } = await params;
  let decoded = penName;
  try {
    decoded = decodeURIComponent(penName);
  } catch {
    decoded = penName;
  }
  return <ProfilePage penName={decoded} />;
}

export default function WriterRoute({ params }: { params: Params }) {
  return (
    <Suspense fallback={null}>
      <ResolvedProfile params={params} />
    </Suspense>
  );
}
