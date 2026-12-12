"use client";

// Root error boundary (SEO-A, S9; quality Q3 shape). Quiet copy
// only: the thrown error, its digest and any stitch text never
// reach the DOM. The boundary itself cannot export metadata;
// the root layout's indexing decision still governs the head.
//
// global-error.tsx (root-layout failure) is SEO-C's Q3 item and
// is intentionally not created here.
import Link from "next/link";

export default function RootError({}: {
  error?: unknown;
  reset?: () => void;
}) {
  return (
    <main className="mx-auto max-w-column px-6 pb-24 pt-20">
      <h1 className="font-serif text-display text-ink">something went wrong.</h1>
      <p className="mt-6 text-ui">try again in a moment.</p>
      <p className="mt-6">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
        >
          back to all threads
        </Link>
      </p>
    </main>
  );
}
