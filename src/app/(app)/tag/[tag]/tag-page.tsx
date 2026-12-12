"use client";

// Simulator-mode tag hub island (SEO-A, S6): the server cannot
// know a browser-local simulator catalog, so in sim/preview modes
// the hub lists knotted threads from the client snapshot. The
// whole site is noindex in these modes (S2), so this island never
// feeds an index; a tag with no knotted threads here reaches the
// not-found boundary client-side (the status limitation of sim
// mode is recorded in docs/backend/build-notes.md). Http mode
// renders this list server-side in page.tsx instead.
import { useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { useStitched } from "@/data/provider";
import { visibleStitches } from "@/domain/rules";
import { threadLabel } from "@/features/reading/format";

export function TagPage({ tag }: { tag: string }) {
  const threads = useStitched((state) => state.threads);
  const me = useStitched((state) => state.me);
  // False during SSR and the first hydration paint, true after:
  // the snapshot lists threads only once mounted, so the empty
  // list must not read as "missing tag" before then.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const listed = threads
    .filter((thread) => thread.knottedAt !== null && thread.tags.includes(tag))
    .map((thread) => ({ thread, visible: visibleStitches(thread, me) }))
    .filter(({ visible }) => visible.length > 0)
    .sort((a, b) =>
      (b.thread.knottedAt ?? "").localeCompare(a.thread.knottedAt ?? ""),
    );

  useEffect(() => {
    if (mounted && listed.length === 0) {
      document.title = "this tag isn't here · stitched thoughts";
      notFound();
    }
  }, [mounted, listed.length]);

  useEffect(() => {
    if (mounted && listed.length > 0) {
      document.title = `#${tag} · stitched thoughts`;
    }
  }, [mounted, listed.length, tag]);

  if (!mounted || listed.length === 0) {
    return null;
  }
  return (
    <section className="mx-auto max-w-column">
      <h1 className="font-serif text-title">#{tag}</h1>
      <p className="mt-3 font-mono text-ui text-ink-soft">
        threads tagged {tag} on stitched thoughts.
      </p>
      <ul className="mt-8 divide-y divide-rule">
        {listed.map(({ thread, visible }) => (
          <li key={thread.id} className="py-5">
            <Link
              href={`/t/${thread.id}`}
              className="font-serif text-piece text-ink underline-offset-4 decoration-rule-strong hover:underline"
            >
              {threadLabel({ ...thread, stitches: visible })}
            </Link>
            <p className="mt-2 font-mono text-meta text-ink-faint">
              knotted {(thread.knottedAt ?? "").slice(0, 10)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
