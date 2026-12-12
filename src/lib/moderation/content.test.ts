import { describe, expect, it } from "vitest";
import {
  PRIVACY_SECTIONS,
  RETENTION_ROWS,
  SUBPROCESSORS,
  TERMS_SECTIONS,
} from "./legal-content";
import {
  AGE_RULE_SENTENCE,
  ANONYMOUS_PROMISE_SENTENCE,
  BLOCK_SEMANTICS_SENTENCE,
  REPORT_REASON_CODES,
  SAFETY_SECTIONS,
  STEWARDS_CANNOT_REVEAL_SENTENCE,
} from "./safety-content";

// Plan 10 content pins: the verbatim sentences the ADRs bind, the
// subprocessor/region list (R12), and plan 09's retention numbers
// must survive any copy edit. Also the house voice rule: no
// exclamation marks in public copy.

function joined(sections: readonly { paragraphs: string[] }[]): string {
  return sections.flatMap((section) => section.paragraphs).join("\n");
}

describe("safety content", () => {
  const text = joined(SAFETY_SECTIONS);

  it("states the 16+ rule verbatim", () => {
    expect(AGE_RULE_SENTENCE).toBe("writers here are 16 or older.");
    expect(text).toContain(AGE_RULE_SENTENCE);
  });

  it("states block semantics (hidden in your reading, not withheld)", () => {
    expect(text).toContain(
      "blocking hides a hand in your reading — it does not delete or withhold the text",
    );
    expect(text).toContain("hide and report is the remedy for abuse");
    expect(text).toContain(BLOCK_SEMANTICS_SENTENCE);
  });

  it("states stewards cannot reveal, and the restricted-access promise", () => {
    expect(text).toContain(STEWARDS_CANNOT_REVEAL_SENTENCE);
    expect(text).toContain(ANONYMOUS_PROMISE_SENTENCE);
    expect(text).toContain("same day");
    expect(text).toContain("no direct messages");
  });

  it("pins the v1 reason-code list to unspecified only", () => {
    expect(REPORT_REASON_CODES).toEqual(["unspecified"]);
  });
});

describe("legal content", () => {
  it("lists every subprocessor with its region", () => {
    const text = SUBPROCESSORS.map((s) => `${s.name} ${s.detail}`).join("\n");
    expect(text).toContain("Neon");
    expect(text).toContain("aws-us-east-1");
    expect(text).toContain("Vercel");
    expect(text).toContain("iad1");
    expect(text).toContain("Resend");
    expect(text).toContain("PostHog US cloud");
    expect(text).toContain("Sentry");
    expect(text).toContain("Cloudflare Turnstile");
  });

  it("carries plan 09's retention numbers", () => {
    const text = RETENTION_ROWS.map((r) => `${r.rows} ${r.rule}`).join("\n");
    expect(text).toContain("30 days");
    expect(text).toContain("90 days");
    expect(text).toContain("48 hours");
    expect(text).toContain("12 months");
    expect(text).toContain("audit_log");
  });

  it("discloses search URLs, observer timing, and vendor limits", () => {
    const text = joined(PRIVACY_SECTIONS);
    expect(text).toContain("/search?q=");
    expect(text).toContain("browser history");
    expect(text).toContain("minute a stitch landed");
    expect(text).toContain("never receive stitch text");
    expect(text).toContain("even after the mark is cleared");
    expect(text).toContain(BLOCK_SEMANTICS_SENTENCE);
  });

  it("terms state the age rule too", () => {
    expect(joined(TERMS_SECTIONS)).toContain(AGE_RULE_SENTENCE);
  });
});

describe("house voice", () => {
  it("no exclamation marks in any public copy", () => {
    const all = [
      joined(SAFETY_SECTIONS),
      joined(PRIVACY_SECTIONS),
      joined(TERMS_SECTIONS),
      ...RETENTION_ROWS.map((r) => r.rule),
    ].join("\n");
    expect(all).not.toContain("!");
  });
});
