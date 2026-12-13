import type { Metadata } from "next";
import Link from "next/link";
import { AppHeader } from "@/features/me";
import { Glyph, navActionClassName } from "@/ui";

export const metadata: Metadata = {
  title: "this isn't here",
};

// F-06: the root boundary sits outside the (app) layout, so it
// renders the app header itself (the root layout's providers wrap
// it) instead of stranding the most lost reader on a bare page.
// The recovery link is the role-5 meta door (back-arrow exception).
export default function NotFound() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-column pl-8 pr-4 pb-16 pt-10 sm:pl-12 wide:pl-6">
        <h1 className="font-serif text-display text-ink">this isn&apos;t here.</h1>
        <p className="mt-6">
          <Link
            href="/"
            className={navActionClassName()}
          >
            <Glyph name="arrow-left" />
            back to all threads
          </Link>
        </p>
      </main>
    </>
  );
}
