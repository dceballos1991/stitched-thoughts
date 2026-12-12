import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "this pen name isn't here",
};

export default function WriterNotFound() {
  return (
    <div>
      <h1 className="font-serif text-display text-ink">this pen name isn&apos;t here.</h1>
      <p className="mt-6">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
        >
          back to all threads
        </Link>
      </p>
    </div>
  );
}
