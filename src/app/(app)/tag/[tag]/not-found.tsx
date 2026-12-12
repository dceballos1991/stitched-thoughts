import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "this tag isn't here",
};

export default function TagNotFound() {
  return (
    <div>
      <h1 className="font-serif text-display text-ink">this tag isn&apos;t here.</h1>
      <p className="mt-6">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink"
        >
          back to all threads
        </Link>
      </p>
    </div>
  );
}
