import type { Metadata } from "next";
import Link from "next/link";
import { Glyph, textActionMutedClass } from "@/ui";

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
          className={textActionMutedClass}
        >
            <Glyph name="arrow-left" />
            back to all threads
        </Link>
        {/* UXME-22: a search suggestion recovers without leaking
            whether the name exists (privacy-identical page). */}
        <Link
          href="/search"
          className={textActionMutedClass}
        >
          <Glyph name="arrow-right" />
          search for a pen name
        </Link>
      </p>
    </div>
  );
}
