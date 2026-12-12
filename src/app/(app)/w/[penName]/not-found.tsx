import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "this pen name isn't here",
};

export default function WriterNotFound() {
  return (
    <div>
      <h1 className="font-serif text-display text-ink">this pen name isn&apos;t here.</h1>
      <p className="mt-6 flex flex-col items-start">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink"
        >
          back to all threads
        </Link>
        {/* UXME-22: a search suggestion recovers without leaking
            whether the name exists (privacy-identical page). */}
        <Link
          href="/search"
          className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink"
        >
          search for a pen name
        </Link>
      </p>
    </div>
  );
}
