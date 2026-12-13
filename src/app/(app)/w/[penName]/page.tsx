import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProfilePage } from "@/features/people/profile";
import { WriterShell } from "@/features/reading/shells";
import type { WriterProfile } from "@/domain/types";
import { getWriterProfilePage } from "@/lib/reads/profile";
import { writerExistsNamed } from "@/lib/reads/seo";
import { signedOutViewer } from "@/lib/reads/serialize";
import {
  INDEX_ROBOTS,
  NOINDEX_ROBOTS,
  resolveRequestIndexing,
} from "@/lib/seo/indexing";

type Params = Promise<{ penName: string }>;

const GENERIC_NOINDEX: Metadata = {
  title: { absolute: "stitched thoughts" },
  robots: NOINDEX_ROBOTS,
};

function decodePenName(penName: string): string {
  try {
    return decodeURIComponent(penName);
  } catch {
    return penName;
  }
}

/**
 * Writer metadata (SEO-A, P0-1): the URL segment is never echoed
 * into the head on its own. In http mode the D-46 existence
 * predicate decides — a writer with no visible named stitch, an
 * unclaimed or deleted name, and a name that never existed are
 * the same real 404 with the same generic head (no pen name in
 * the title). Simulator and preview modes return the generic
 * noindex title; the client island carries the profile there.
 * No counts and no stitch text ever enter these tags; the frozen
 * stats line stays page display only.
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
  const { penName } = await params;
  const decoded = decodePenName(penName);
  let exists: boolean;
  try {
    exists = await writerExistsNamed(decoded);
  } catch {
    return GENERIC_NOINDEX;
  }
  if (!exists) {
    notFound();
  }
  const description = `named stitches by ${decoded} on stitched thoughts.`;
  const canonical = `/w/${encodeURIComponent(decoded)}`;
  return {
    title: decoded,
    description,
    alternates: { canonical },
    robots: INDEX_ROBOTS,
    openGraph: {
      type: "website",
      url: canonical,
      title: decoded,
      description,
    },
    twitter: {
      card: "summary_large_image",
      title: decoded,
      description,
    },
  };
}

async function ResolvedProfile({ params }: { params: Params }) {
  const { penName } = await params;
  const decoded = decodePenName(penName);
  const { mode } = await resolveRequestIndexing();
  if (mode === "noindex") {
    return <ProfilePage penName={decoded} />;
  }
  let initialProfile: WriterProfile | null = null;
  try {
    const page = await getWriterProfilePage(decoded, signedOutViewer());
    initialProfile = page.profile;
  } catch {
    return <ProfilePage penName={decoded} />;
  }
  if (initialProfile === null) {
    notFound();
  }
  return <ProfilePage penName={decoded} initialProfile={initialProfile} />;
}

export default function WriterRoute({ params }: { params: Params }) {
  return (
    <Suspense fallback={<WriterShell />}>
      <ResolvedProfile params={params} />
    </Suspense>
  );
}
