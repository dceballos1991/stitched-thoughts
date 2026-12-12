"use client";

// Root error boundary (SEO-A, S9; quality Q3 shape). Quiet copy
// only: the thrown error, its digest and any stitch text never
// reach the DOM. The boundary itself cannot export metadata;
// the root layout's indexing decision still governs the head.
//
// F-06/F-07: the boundary renders the app header (it sits inside
// the root layout's providers) and wires Next's `reset` as a
// "try again" button, so a transient failure retries in place
// instead of abandoning the page. The home link keeps its
// underline at rest.
//
// Root-layout failure is global-error.tsx's job (seo-c Q3,
// landed by the integrator).
import Link from "next/link";
import { AppHeader } from "@/features/me";
import { Button } from "@/ui";

export default function RootError({
  reset,
}: {
  error?: unknown;
  reset?: () => void;
}) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-column px-6 pb-24 pt-10">
        <h1 className="font-serif text-display text-ink">something went wrong.</h1>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {reset !== undefined ? (
            <Button type="button" variant="secondary" onClick={reset}>
              try again in a moment.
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
    </>
  );
}
