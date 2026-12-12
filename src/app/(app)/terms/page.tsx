import type { Metadata } from "next";
import { TERMS_INTRO, TERMS_SECTIONS } from "@/lib/moderation/legal-content";

// Public terms page (plan 10, D-48). Founder/counsel supply final
// text before launch; rendered signed-out from legal-content.ts data.

export const metadata: Metadata = {
  title: "terms",
  description: "the terms for writing on stitched thoughts.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <section className="mx-auto max-w-column">
      <h1 className="font-serif text-title">terms.</h1>
      <p className="mt-3 font-mono text-ui text-ink-soft">{TERMS_INTRO}</p>
      {TERMS_SECTIONS.map((section) => (
        <div key={section.heading} className="mt-8">
          <h2 className="font-serif text-piece">{section.heading}</h2>
          {section.paragraphs.map((paragraph, index) => (
            <p key={index} className="mt-3 text-ui">
              {paragraph}
            </p>
          ))}
        </div>
      ))}
    </section>
  );
}
