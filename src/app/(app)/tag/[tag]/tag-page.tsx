"use client";

// Simulator-mode tag hub island (SEO-A, S6): the server cannot
// know a browser-local simulator catalog, so in sim/preview modes
// the hub lists knotted threads from the client snapshot. The
// whole site is noindex in these modes (S2), so this island never
// feeds an index; a tag carried by no visible thread reaches the
// not-found boundary client-side (the status limitation of sim
// mode is recorded in docs/backend/build-notes.md). Http mode
// renders this list server-side in page.tsx instead.
//
// F-02: the empty check is gated on the provider `ready` flag, not
// mounted alone — on a cold load the first mounted render still
// carries the empty server snapshot, and notFound() fired before
// the sim state hydrated, 404ing every hub. A tag carried only by
// open threads renders a quiet hub instead of the 404 copy.
import { useEffect, useSyncExternalStore } from "react";
import { notFound } from "next/navigation";
import { useStitched } from "@/data/provider";
import { visibleStitches } from "@/domain/rules";
import { IntentLink } from "@/ui";
import { threadLabel } from "@/features/reading/format";
import { TagShell } from "@/features/reading/shells";

export function TagPage({ tag }: { tag: string }) {
  const threads = useStitched((state) => state.threads);
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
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
  const openListed = threads
    .filter((thread) => thread.knottedAt === null && thread.tags.includes(tag))
    .map((thread) => ({ thread, visible: visibleStitches(thread, me) }))
    .filter(({ visible }) => visible.length > 0);
  const hasTag = listed.length > 0 || openListed.length > 0;
  const settled = mounted && ready;

  useEffect(() => {
    if (settled && !hasTag) {
      document.title = "this tag isn't here · stitched thoughts";
      notFound();
    }
  }, [settled, hasTag]);

  useEffect(() => {
    if (settled && hasTag) {
      document.title = `#${tag} · stitched thoughts`;
    }
  }, [settled, hasTag, tag]);

  // Known threads render at once from the snapshot in memory
  // (perf-nav P2); `settled` only gates the not-found decision
  // above. With nothing known the shell stands instead of blank.
  if (!hasTag) {
    return <TagShell />;
  }
  return (
    <section className="mx-auto max-w-column">
      <h1 className="font-serif text-title">#{tag}</h1>
      <p className="mt-3 font-mono text-ui text-ink-soft">
        threads tagged {tag} on stitched thoughts.
      </p>
      {listed.length === 0 ? (
        <p className="mt-8 font-mono text-ui text-ink-soft">
          nothing knotted under #{tag} yet.
        </p>
      ) : null}
      <ul className="mt-8 divide-y divide-rule">
        {listed.map(({ thread, visible }) => (
          <li key={thread.id} className="py-4">
            <IntentLink
              href={`/t/${thread.id}`}
              className="inline-flex min-h-11 items-center font-serif text-piece text-ink underline-offset-4 decoration-rule-strong transition-colors duration-quick ease-ink hover:underline active:text-ink"
            >
              {threadLabel({ ...thread, stitches: visible })}
            </IntentLink>
            <p className="mt-2 font-mono text-meta text-ink-faint">
              knotted {(thread.knottedAt ?? "").slice(0, 10)}
            </p>
          </li>
        ))}
        {openListed.map(({ thread, visible }) => (
          <li key={thread.id} className="py-4">
            <IntentLink
              href={`/t/${thread.id}`}
              className="inline-flex min-h-11 items-center font-serif text-piece text-ink underline-offset-4 decoration-rule-strong transition-colors duration-quick ease-ink hover:underline active:text-ink"
            >
              {threadLabel({ ...thread, stitches: visible })}
            </IntentLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
