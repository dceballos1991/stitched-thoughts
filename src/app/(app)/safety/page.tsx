import type { Metadata } from "next";
import { SAFETY_INTRO, SAFETY_SECTIONS } from "@/lib/moderation/safety-content";

// Public safety page (plan 10, Gate B). Rendered signed-out from
// safety-content.ts data; no DB, no session, no client JS.

export const metadata: Metadata = {
  title: "safety",
  description: "how reporting and moderation work on stitched thoughts.",
  alternates: { canonical: "/safety" },
};

export default function SafetyPage() {
  return (
    <section className="mx-auto max-w-column">
      <h1 className="font-serif text-title">safety.</h1>
      <p className="mt-3 font-mono text-ui text-ink-soft">{SAFETY_INTRO}</p>
      {SAFETY_SECTIONS.map((section) => (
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
