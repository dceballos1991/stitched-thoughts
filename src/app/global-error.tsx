"use client";

// Global error boundary (seo-c Q3 item, landed by the integrator:
// SEO-A shipped the root error.tsx and left this file to C, but no
// branch created it). It replaces the root layout when the layout
// itself fails, so it renders its own <html>/<body> and imports the
// global stylesheet directly. Quiet copy only, mirroring
// error.tsx: the thrown error, its digest and any stitch text
// never reach the DOM.
//
// F-06/F-07: with no providers available here, a static wordmark
// bar stands in for the app header, and `reset` is wired as a
// retry button beside the way home.
import Link from "next/link";
import { Button } from "@/ui";
import "./globals.css";

export default function GlobalError({
  reset,
}: {
  error?: unknown;
  reset?: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <header className="border-b border-rule bg-texture-paper">
          <div className="mx-auto flex h-14 w-full max-w-column items-center pl-10 pr-6 sm:pl-12 wide:pl-6">
            <Link
              href="/"
              className="flex min-h-11 items-center whitespace-nowrap font-serif text-meta text-ink sm:text-title"
            >
              Stitched Thoughts
            </Link>
          </div>
        </header>
        <main className="mx-auto max-w-column px-6 pb-24 pt-10">
          <h1 className="font-serif text-display text-ink">something went wrong.</h1>
          <p className="mt-6 text-ui">try again in a moment.</p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {reset !== undefined ? (
              <Button type="button" variant="secondary" onClick={reset}>
                try again
              </Button>
            ) : null}
            <Link
              href="/"
              className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink"
            >
              back to all threads
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
