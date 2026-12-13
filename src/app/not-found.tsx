import type { Metadata } from "next";
import Link from "next/link";
import { AppHeader } from "@/features/me";

export const metadata: Metadata = {
  title: "this isn't here",
};

// F-06: the root boundary sits outside the (app) layout, so it
// renders the app header itself (the root layout's providers wrap
// it) instead of stranding the most lost reader on a bare page.
// The recovery link carries its underline at rest, on touch too.
export default function NotFound() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-column pl-8 pr-4 pb-16 pt-10 sm:pl-12 wide:pl-6">
        <h1 className="font-serif text-display text-ink">this isn&apos;t here.</h1>
        <p className="mt-6">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink"
          >
            back to all threads
          </Link>
        </p>
      </main>
    </>
  );
}
