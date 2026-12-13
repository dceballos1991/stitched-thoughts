import type { Metadata } from "next";
import Link from "next/link";
import { Glyph, textActionMutedClass } from "@/ui";

export const metadata: Metadata = {
  title: "this thread isn't here",
};

export default function ThreadNotFound() {
  return (
    <div>
      <h1 className="font-serif text-display text-ink">this thread isn&apos;t here.</h1>
      <p className="mt-6">
        <Link
          href="/"
          className={textActionMutedClass}
        >
            <Glyph name="arrow-left" />
            back to all threads
        </Link>
      </p>
    </div>
  );
}
