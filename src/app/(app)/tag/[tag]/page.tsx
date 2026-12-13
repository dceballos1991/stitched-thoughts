import { Suspense } from "react";
import { io } from "next/cache";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { normalizeTag } from "@/domain/rules";
import { navLinkClassName } from "@/ui";
import { getTagKnottedCount, getTagPage } from "@/lib/reads/seo";
import {
  INDEX_ROBOTS,
  NOINDEX_ROBOTS,
  resolveRequestIndexing,
} from "@/lib/seo/indexing";
import { TagShell } from "@/features/reading/shells";
import { TagPage } from "./tag-page";

type Params = Promise<{ tag: string }>;

function decodeTag(tag: string): string {
  try {
    return decodeURIComponent(tag);
  } catch {
    return tag;
  }
}

/**
 * The canonical tag slug for a URL segment, with the routing
 * consequences applied: an unusable tag is a real 404 in both
 * modes; a usable but non-canonical spelling permanently
 * redirects to the normalized slug.
 */
function resolveTag(decoded: string): string {
  const normalized = normalizeTag(decoded);
  if (normalized === null) {
    notFound();
  }
  if (normalized !== decoded) {
    permanentRedirect(`/tag/${encodeURIComponent(normalized)}`);
  }
  return normalized;
}

/**
 * Tag hub metadata (SEO-A, S6): indexable only in http mode with
 * at least three knotted visible threads. One or two knotted
 * threads render the hub noindex; zero is a real 404. Simulator
 * and preview modes are noindex everywhere (S2) and never query.
 * No counts appear in any tag — the hub lists threads, never
 * tallies (F9).
 */
export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { tag } = await params;
  const slug = resolveTag(decodeTag(tag));
  const canonical = `/tag/${encodeURIComponent(slug)}`;
  const description = `threads tagged ${slug} on stitched thoughts.`;
  const { mode } = await resolveRequestIndexing();
  if (mode === "noindex") {
    return {
      title: `#${slug}`,
      description,
      alternates: { canonical },
      robots: NOINDEX_ROBOTS,
    };
  }
  let knottedCount: number;
  try {
    knottedCount = await getTagKnottedCount(slug);
  } catch {
    return {
      title: `#${slug}`,
      description,
      alternates: { canonical },
      robots: NOINDEX_ROBOTS,
    };
  }
  if (knottedCount === 0) {
    notFound();
  }
  return {
    title: `#${slug}`,
    description,
    alternates: { canonical },
    robots: knottedCount >= 3 ? INDEX_ROBOTS : NOINDEX_ROBOTS,
    openGraph: {
      type: "website",
      url: canonical,
      title: `#${slug}`,
      description,
    },
    twitter: {
      card: "summary_large_image",
      title: `#${slug}`,
      description,
    },
  };
}

async function ResolvedTag({ params }: { params: Params }) {
  const { tag } = await params;
  const slug = resolveTag(decodeTag(tag));
  const { mode } = await resolveRequestIndexing();
  if (mode === "noindex") {
    return <TagPage tag={slug} />;
  }
  let data: Awaited<ReturnType<typeof getTagPage>>;
  try {
    // The hub loader buckets by the current minute. Await io() so
    // the clock read is request-time (Cache Components would
    // otherwise log a sync-IO error per runtime prerender: the
    // headers() read above does not exempt a later sync read),
    // then pass the date in so the loader itself reads no clock.
    await io();
    data = await getTagPage(slug, { now: new Date() });
  } catch {
    return <TagPage tag={slug} />;
  }
  if (data.knottedCount === 0) {
    notFound();
  }
  return (
    <section className="mx-auto max-w-column">
      <h1 className="font-serif text-title">#{slug}</h1>
      <p className="mt-3 font-mono text-ui text-ink-soft">
        threads tagged {slug} on stitched thoughts.
      </p>
      <ul className="mt-8 divide-y divide-rule">
        {data.threads.map((thread) => (
          <li key={thread.id} className="py-4">
            <Link
              href={`/t/${thread.id}`}
              className={navLinkClassName("inline-flex min-h-11 items-center font-serif text-piece text-ink")}
            >
              {thread.label}
            </Link>
            <p className="mt-2 font-mono text-meta text-ink-faint">
              knotted {thread.knottedDay}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The hub read (clock bucket + database) sits inside Suspense so
// Cache Components prerenders the shell; io() in ResolvedTag keeps
// the hole request-time instead of erroring on the clock read.
export default function TagRoute({ params }: { params: Params }) {
  return (
    <Suspense fallback={<TagShell />}>
      <ResolvedTag params={params} />
    </Suspense>
  );
}
