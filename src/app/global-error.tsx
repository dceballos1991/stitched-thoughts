"use client";

// Global error boundary (seo-c Q3 item, landed by the integrator:
// SEO-A shipped the root error.tsx and left this file to C, but no
// branch created it). It replaces the root layout when the layout
// itself fails, so it renders its own <html>/<body> and imports the
// global stylesheet directly. Quiet copy only, mirroring
// error.tsx: the thrown error, its digest and any stitch text
// never reach the DOM.
import Link from "next/link";
import "./globals.css";

export default function GlobalError({}: {
  error?: unknown;
  reset?: () => void;
}) {
  return (
    <html lang="en">
      <body>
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
      </body>
    </html>
  );
}
