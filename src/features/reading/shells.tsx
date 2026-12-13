"use client";

/**
 * Layout-stable shells (perf-nav P4): quiet blank space of the right
 * shape where a page's data has not landed yet — never a shimmer, never
 * fake words. Each shell mirrors the loaded frame's rhythm (same rows,
 * same heights from the same tokens) so content settles in without the
 * column jumping. The faint "loading." line survives only
 * where the audit keeps it (inside sheets whose fetch is the wait).
 *
 * Client module (w5-perf): `DelayedThreadShell` needs a timer. The pure
 * shells stay markup-only and are imported by server fallbacks as
 * before; the boundary cost is one small client module.
 */

import { useEffect, useState } from "react";

function Bar({ className }: { className: string }): React.ReactNode {
  return <span className={`block rounded-xs bg-ink-wash ${className}`} />;
}

function PieceLines({ widths }: { widths: string[] }): React.ReactNode {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      {widths.map((width, index) => (
        <Bar key={index} className={`h-5 ${width}`} />
      ))}
    </div>
  );
}

/** The thread page before its body is known: back row, meta, title, first lines. */
export function ThreadShell(): React.ReactNode {
  return (
    <div data-shell="thread" aria-hidden="true">
      <div className="flex min-h-11 items-center">
        <Bar className="h-4 w-44" />
      </div>
      <div className="mt-8">
        <Bar className="h-4 w-2/3" />
      </div>
      <Bar className="mt-2 h-8 w-1/2" />
      <div className="mt-8">
        <PieceLines widths={["w-full", "w-11/12", "w-4/5", "w-full", "w-3/5"]} />
      </div>
    </div>
  );
}

/**
 * The thread shell, delayed (w5-perf): renders nothing for the first
 * 150 ms of waiting, then stands in the thread shell's place. A warm
 * navigation (prefetched payload, snapshot thread) replaces the
 * previous screen with content well inside that window, so the grey
 * shell never flashes on a fast tap; it appears only when real waiting
 * has already happened. Used as the /t/[id] Suspense fallback and by
 * ThreadPage's own not-yet-known branch.
 */
export function DelayedThreadShell(): React.ReactNode {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 150);
    return () => clearTimeout(timer);
  }, []);
  return show ? <ThreadShell /> : null;
}

/** The writer profile before its page lands: pen name, stats line, mark row, cards. */
export function WriterShell(): React.ReactNode {
  return (
    <div data-shell="writer" aria-hidden="true" className="flex flex-col gap-12">
      <div className="flex flex-col items-start gap-4">
        <Bar className="h-12 w-1/2" />
        <Bar className="h-4 w-1/3" />
        <Bar className="h-10 w-40" />
      </div>
      <div className="flex flex-col divide-y divide-rule">
        {[0, 1].map((index) => (
          <div key={index} className="py-10 first:pt-0 last:pb-2">
            <Bar className="h-6 w-1/2" />
            <div className="mt-3">
              <PieceLines widths={["w-full", "w-4/5"]} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The tag hub before its list lands: tag title, the standing line, rows. */
export function TagShell(): React.ReactNode {
  return (
    <div data-shell="tag" aria-hidden="true">
      <Bar className="h-8 w-32" />
      <Bar className="mt-3 h-5 w-2/3" />
      <div className="mt-8 flex flex-col divide-y divide-rule">
        {[0, 1, 2].map((index) => (
          <div key={index} className="py-4">
            <Bar className="h-6 w-1/2" />
            <Bar className="mt-2 h-4 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The search page before the client is ready: display head plus the input well. */
export function SearchShell(): React.ReactNode {
  return (
    <div data-shell="search" aria-hidden="true" className="flex flex-col gap-8">
      <Bar className="h-12 w-40" />
      <Bar className="h-11 w-full" />
      <PieceLines widths={["w-1/2", "w-1/3"]} />
    </div>
  );
}

/** /me before the account is known: pen name, page nav, then section frames. */
export function MeShell(): React.ReactNode {
  return (
    <div data-shell="me" aria-hidden="true" className="flex flex-col gap-12">
      <div className="flex flex-col gap-8">
        <Bar className="h-12 w-1/3" />
        <Bar className="h-11 w-2/3" />
      </div>
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex flex-col gap-6 border-t border-rule pt-8">
          <Bar className="h-4 w-32" />
          <PieceLines widths={["w-2/3", "w-1/2"]} />
        </div>
      ))}
    </div>
  );
}

/** The feed before the client is ready: hero lines, the two today
 *  sections, the tab row, the doors placeholder, then card frames —
 *  each at its loaded height so nothing jumps on settle. */
export function FeedShell(): React.ReactNode {
  return (
    <div data-shell="feed" aria-hidden="true">
      <div className="mb-8 flex flex-col gap-1 sm:mb-10">
        <Bar className="h-8 w-3/4" />
        <Bar className="h-8 w-4/5" />
        <Bar className="h-8 w-2/3" />
      </div>
      <div className="mb-8 flex flex-col gap-10 sm:mb-10">
        <div className="flex flex-col gap-3">
          <Bar className="h-4 w-28" />
          <Bar className="h-6 w-3/4" />
          <Bar className="h-8 w-24" />
        </div>
        <div className="flex flex-col gap-3">
          <Bar className="h-4 w-28" />
          <Bar className="h-8 w-1/3" />
          <Bar className="h-4 w-1/2" />
          <Bar className="h-9 w-36" />
        </div>
      </div>
      <Bar className="h-5 w-1/3" />
      <div className="mt-7 flex flex-col gap-1">
        <Bar className="h-4 w-1/3" />
        <div className="flex flex-col divide-y divide-rule">
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex min-h-11 items-center py-2">
              <Bar className="h-5 w-2/3" />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-4 flex flex-col divide-y divide-rule">
        {[0, 1].map((index) => (
          <div key={index} className="py-10 first:pt-8 last:pb-6">
            <Bar className="h-6 w-1/2" />
            <div className="mt-3">
              <PieceLines widths={["w-full", "w-11/12", "w-3/5"]} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** One /me section while its own read is in flight (perf-nav waterfall). */
export function SectionBlank({ rows = 2 }: { rows?: number }): React.ReactNode {
  return (
    <div data-shell="section" aria-hidden="true" className="flex flex-col gap-3 py-2">
      {Array.from({ length: rows }, (_, index) => (
        <Bar key={index} className={`h-5 ${index === 0 ? "w-2/3" : "w-1/2"}`} />
      ))}
    </div>
  );
}

/** The root fallback: the header bar at its fired height, wordmark real. */
export function RootShell(): React.ReactNode {
  return (
    <div data-shell="root" aria-hidden="true" className="sticky top-0 z-40 border-b border-rule bg-texture-paper">
      <div className="mx-auto flex h-14 w-full max-w-column items-center justify-between gap-1 pl-2 pr-1 xs:gap-2 xs:pl-8 xs:pr-4 sm:gap-4 sm:pl-12 sm:pr-6 wide:pl-6">
        <span className="font-serif text-ui text-ink sm:text-title">Stitched Thoughts</span>
        <Bar className="h-5 w-24" />
      </div>
    </div>
  );
}

/** A form page's frame (sign-in and kin): title, standing lines, the well. */
export function FormShell(): React.ReactNode {
  return (
    <div data-shell="form" aria-hidden="true">
      <Bar className="h-8 w-40" />
      <div className="mt-4">
        <PieceLines widths={["w-4/5", "w-3/5"]} />
      </div>
      <Bar className="mt-6 h-11 w-full" />
      <Bar className="mt-4 h-9 w-32" />
    </div>
  );
}
