import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REJECT_CONFIDENCE_MIN as FROZEN_MIN } from "./moderate";
import {
  PROMPT_VERSION,
  REJECT_CONFIDENCE_MIN,
  TIER1_SYSTEM_PROMPT,
  TIER2_SYSTEM_PROMPT,
} from "./prompts";

function extract(begin: string, end: string): string {
  const md = readFileSync(
    join(process.cwd(), "docs/moderation/policy-prompt.md"),
    "utf8",
  );
  const start = md.indexOf(begin) + begin.length;
  const stop = md.indexOf(end, start);
  return md.slice(start, stop).replace(/^\n+|\n+$/g, "");
}

describe("policy prompts (lockstep with docs/moderation/policy-prompt.md)", () => {
  it("tier-1 text matches the policy file between its markers", () => {
    const expected = extract(
      "=== BEGIN TIER 1 SYSTEM PROMPT (write-time classifier) ===",
      "=== END TIER 1 SYSTEM PROMPT ===",
    );
    expect(TIER1_SYSTEM_PROMPT).toBe(expected);
  });

  it("tier-2 text matches the policy file between its markers", () => {
    const expected = extract(
      "=== BEGIN TIER 2 REVIEW PROMPT (async review of holds and reports) ===",
      "=== END TIER 2 REVIEW PROMPT ===",
    );
    expect(TIER2_SYSTEM_PROMPT).toBe(expected);
  });

  it("re-exports the frozen confidence floor and stamps a version", () => {
    expect(REJECT_CONFIDENCE_MIN).toBe(FROZEN_MIN);
    expect(REJECT_CONFIDENCE_MIN).toBe(0.9);
    expect(PROMPT_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
    // The stable prefix leads: policy before worked examples.
    expect(TIER1_SYSTEM_PROMPT.indexOf("POLICY (binding")).toBeLessThan(
      TIER1_SYSTEM_PROMPT.indexOf("Worked examples"),
    );
    expect(TIER2_SYSTEM_PROMPT.indexOf("POLICY (binding")).toBeLessThan(
      TIER2_SYSTEM_PROMPT.indexOf("Worked examples"),
    );
  });
});
