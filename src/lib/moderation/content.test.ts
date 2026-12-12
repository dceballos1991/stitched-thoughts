import { describe, expect, it } from "vitest";
import { MODERATION_CATEGORIES } from "./moderate";
import {
  MODERATION_CATEGORY_SENTENCES,
  MODERATION_HIDE_APPEAL_SENTENCE,
  PRIVACY_SECTIONS,
  RETENTION_ROWS,
  SUBPROCESSORS,
  TERMS_SECTIONS,
  TERMS_VERSION_WITH_AI_CLAUSE,
  configuredModerationModelIds,
  moderationCategorySentence,
  moderationVendorNameForModelId,
  moderationVendorsForModelIds,
  subprocessorListForEnv,
} from "./legal-content";
import {
  AGE_RULE_SENTENCE,
  AI_HIDE_PROVISIONAL_SENTENCE,
  ANONYMOUS_PROMISE_SENTENCE,
  AUTOMATED_FIRST_READ_SENTENCE,
  BLOCK_SEMANTICS_SENTENCE,
  REPORT_REASON_CODES,
  SAFETY_SECTIONS,
  SHORT_IS_FINE_SENTENCE,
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
      ...Object.values(MODERATION_CATEGORY_SENTENCES),
      MODERATION_HIDE_APPEAL_SENTENCE,
    ].join("\n");
    expect(all).not.toContain("!");
  });
});

describe("automated moderation copy (plan 20, WP-F)", () => {
  const safetyText = joined(SAFETY_SECTIONS);
  const privacyText = joined(PRIVACY_SECTIONS);

  it("safety states the automated first read, provisional hides, and short is fine", () => {
    expect(safetyText).toContain(AUTOMATED_FIRST_READ_SENTENCE);
    expect(safetyText).toContain(AI_HIDE_PROVISIONAL_SENTENCE);
    expect(safetyText).toContain(SHORT_IS_FINE_SENTENCE);
    expect(safetyText).toContain("any steward can restore the words");
    expect(safetyText).toContain("only the owner can undo it");
    expect(safetyText).toContain("sampled checks cover the rest");
    expect(safetyText).toContain("waits unpublished for its second read");
    expect(safetyText).toContain("your words are kept");
  });

  it("the superseded reports sentence is rewritten, not silently kept", () => {
    expect(safetyText).not.toContain(
      "reports alone never hide anything: a steward reads, then hides or dismisses",
    );
    expect(safetyText).toContain(
      "weighted reports open an automated review that a steward then oversees",
    );
    expect(safetyText).toContain("a burst of brand-new accounts");
  });

  it("privacy states exactly what leaves the house and the D-47 residuals", () => {
    expect(privacyText).toContain("never pen names, account ids, emails");
    expect(privacyText).toContain("hand numbers");
    expect(privacyText).toContain("is not stored");
    expect(privacyText).toContain("no writer link");
    expect(privacyText).toContain("disappear a few minutes after posting");
    expect(privacyText).toContain("are not recalled");
    expect(privacyText).toContain("standard retention for API content");
    expect(privacyText).toContain("pending founder step");
  });

  it("retention table carries the moderation rows and numbers", () => {
    const text = RETENTION_ROWS.map((r) => `${r.rows} ${r.rule}`).join("\n");
    expect(text).toContain("moderation attempts");
    expect(text).toContain("text is never stored");
    expect(text).toContain("moderation verdicts");
    expect(text).toContain("purged with the stitch");
    expect(text).toContain("moderation review jobs");
    expect(text).toContain("90 days after finishing");
    expect(text).toContain("second-read submissions");
    expect(text).toContain("rejected-at-write text");
    expect(text).toContain("never stored server-side");
  });

  it("terms state the AI clause version slot", () => {
    expect(TERMS_VERSION_WITH_AI_CLAUSE).toBe("v2");
    expect(joined(TERMS_SECTIONS)).toContain(
      `version ${TERMS_VERSION_WITH_AI_CLAUSE}`,
    );
    expect(joined(TERMS_SECTIONS)).toContain(AI_HIDE_PROVISIONAL_SENTENCE);
  });
});

describe("registry-derived AI subprocessor names (M14/M15)", () => {
  it("derives vendor names from model ids, deduplicated in first-seen order", () => {
    expect(
      moderationVendorsForModelIds([
        "deepinfra/openai/gpt-oss-20b",
        "anthropic/claude-haiku-5-5",
        "deepinfra/openai/gpt-oss-120b",
        undefined,
        null,
      ]),
    ).toEqual(["DeepInfra", "Anthropic"]);
    expect(moderationVendorNameForModelId("meta/muse-ember-1.1")).toBe("Meta");
    expect(moderationVendorNameForModelId("groq/openai/gpt-oss-safeguard-20b")).toBe(
      "Groq",
    );
  });

  it("never names eval-only or excluded vendors", () => {
    expect(moderationVendorNameForModelId("openrouter/openai/gpt-x")).toBeNull();
    expect(moderationVendorNameForModelId("deepseek/deepseek-chat")).toBeNull();
    expect(moderationVendorNameForModelId("google/gemini-x")).toBeNull();
    expect(moderationVendorNameForModelId("perspective/x")).toBeNull();
  });

  it("appends AI rows to the base subprocessor list only when configured", () => {
    const off = subprocessorListForEnv({});
    expect(off.map((s) => s.name)).toEqual(SUBPROCESSORS.map((s) => s.name));
    const on = subprocessorListForEnv({
      MODERATION_MODEL_T1: "deepinfra/openai/gpt-oss-20b",
      MODERATION_MODEL_T2: "groq/openai/gpt-oss-safeguard-20b",
    });
    expect(on.slice(SUBPROCESSORS.length)).toEqual([
      { name: "DeepInfra", detail: "AI moderation of stitch texts" },
      { name: "Groq", detail: "AI moderation of stitch texts" },
    ]);
    expect(
      configuredModerationModelIds({
        MODERATION_MODEL_T1: "a/b",
        MODERATION_MODEL_T2: "a/b",
      }),
    ).toEqual(["a/b"]);
  });

  it("static copy hard-codes no AI vendor name", () => {
    const staticCopy = [
      joined(PRIVACY_SECTIONS),
      ...SUBPROCESSORS.map((s) => `${s.name} ${s.detail}`),
    ].join("\n");
    for (const vendor of ["Anthropic", "OpenAI", "DeepInfra", "Groq", "Mistral"]) {
      expect(staticCopy, vendor).not.toContain(vendor);
    }
  });
});

describe("moderation category sentences", () => {
  it("covers every frozen category exactly once, house voice, period-terminated", () => {
    expect(Object.keys(MODERATION_CATEGORY_SENTENCES).sort()).toEqual(
      [...MODERATION_CATEGORIES].sort(),
    );
    for (const category of MODERATION_CATEGORIES) {
      const sentence = moderationCategorySentence(category);
      expect(sentence.endsWith("."), category).toBe(true);
      expect(sentence, category).not.toContain("!");
    }
  });

  it("states legal grounds as real-person readings and offers the appeal route", () => {
    expect(MODERATION_CATEGORY_SENTENCES["legal-dox"]).toContain(
      "real person's private details",
    );
    expect(MODERATION_CATEGORY_SENTENCES["legal-threat"]).toContain(
      "threat aimed at a real person",
    );
    expect(MODERATION_CATEGORY_SENTENCES["legal-minor"]).toContain(
      "sexual content involving a minor",
    );
    expect(MODERATION_CATEGORY_SENTENCES["legal-harassment"]).toContain(
      "targeted harassment of a real person",
    );
    expect(MODERATION_HIDE_APPEAL_SENTENCE).toContain("report the stitch to ask");
    expect(MODERATION_CATEGORY_SENTENCES["second-read-kept"]).toContain(
      "second read kept your words",
    );
  });
});
