import type { Metadata } from "next";
import { getEnv } from "@/lib/env";
import {
  PRIVACY_INTRO,
  PRIVACY_SECTIONS,
  RETENTION_ROWS,
  SUBPROCESSORS,
  subprocessorListForEnv,
} from "@/lib/moderation/legal-content";

// Public privacy page (plan 10, D-48). Founder/counsel supply final
// text before launch; the binding disclosures live in legal-content.ts
// as data. Rendered signed-out; no DB, no session, no client JS.

export const metadata: Metadata = {
  title: "privacy",
  description: "how stitched thoughts keeps anonymous writing anonymous.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  // M14: AI-moderation vendor rows derive from the configured model
  // ids (registry-derived, never hard-coded). Unreadable env falls
  // back to the base list so the page never fails closed.
  let subprocessors = SUBPROCESSORS;
  try {
    subprocessors = subprocessorListForEnv(getEnv());
  } catch {
    subprocessors = SUBPROCESSORS;
  }
  return (
    <section className="mx-auto max-w-column">
      <h1 className="font-serif text-title">privacy.</h1>
      <p className="mt-3 font-mono text-ui text-ink-soft">{PRIVACY_INTRO}</p>
      {PRIVACY_SECTIONS.slice(0, 6).map((section) => (
        <div key={section.heading} className="mt-8">
          <h2 className="font-serif text-piece">{section.heading}</h2>
          {section.paragraphs.map((paragraph, index) => (
            <p key={index} className="mt-3 text-ui">
              {paragraph}
            </p>
          ))}
        </div>
      ))}

      <div className="mt-8">
        <h2 className="font-serif text-piece">subprocessors.</h2>
        <p className="mt-3 text-ui">
          the handful of services that touch this house, and where:
        </p>
        <ul className="mt-3 flex flex-col gap-2">
          {subprocessors.map((subprocessor) => (
            <li key={subprocessor.name} className="text-ui">
              <span className="font-mono text-meta text-ink-soft">
                {subprocessor.name}
              </span>{" "}
              — {subprocessor.detail}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-8">
        <h2 className="font-serif text-piece">how long things stay.</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-ui">
            <thead>
              <tr className="border-b border-rule text-left">
                <th className="py-2 pr-4 font-mono text-meta font-normal text-ink-soft">
                  rows
                </th>
                <th className="py-2 font-mono text-meta font-normal text-ink-soft">
                  rule
                </th>
              </tr>
            </thead>
            <tbody>
              {RETENTION_ROWS.map((row) => (
                <tr key={row.rows} className="border-b border-rule">
                  <td className="py-2 pr-4 font-mono text-meta">{row.rows}</td>
                  <td className="py-2">{row.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {PRIVACY_SECTIONS.slice(6).map((section) => (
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
