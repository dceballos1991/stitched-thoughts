import { describe, expect, it } from "vitest";
import { moderationBudgetUsdOf, moderationModeOf, parseEnv } from "@/lib/env";
import {
  DISPOSITIONS,
  MODERATION_CATEGORIES,
  REJECT_CONFIDENCE_MIN,
  REVIEW_SOURCES,
  TIER1_REASONS,
  moderateAtWrite,
  stubModerator,
  type Tier1Input,
} from "./moderate";
import { createModeratorFromEnv, resolveModelEntry } from "./models";

const input: Tier1Input = {
  candidateText: "the ferry was late again",
  previousText: "nobody on the quay minded",
  sameHandAsPrevious: false,
  form: "story",
};

describe("WP-A moderation contract stubs", () => {
  it("freezes the closed enums and the reject confidence floor", () => {
    expect(REJECT_CONFIDENCE_MIN).toBe(0.9);
    expect(TIER1_REASONS).toContain("legal-floor");
    expect(TIER1_REASONS).toContain("borderline");
    expect(DISPOSITIONS).toContain("quarantine");
    expect(DISPOSITIONS).toContain("over-cap");
    expect(REVIEW_SOURCES).toContain("second-read");
    expect(MODERATION_CATEGORIES).toContain("second-read-kept");
  });

  it("stub moderator passes tier 1 and keeps tier 2", async () => {
    await expect(stubModerator.tier1(input)).resolves.toMatchObject({
      verdict: "pass",
      reason: "sincere",
    });
    await expect(
      stubModerator.tier2({
        candidateText: input.candidateText,
        thread: [{ hand: 1, text: "nobody on the quay minded" }],
        form: "story",
        priorTier1: null,
        reportSummary: null,
      }),
    ).resolves.toMatchObject({ verdict: "keep", reason: "sincere" });
  });

  it("stub moderateAtWrite fails open as unavailable", async () => {
    await expect(moderateAtWrite(stubModerator, input)).resolves.toBe(
      "unavailable",
    );
  });

  it("stub registry resolves nothing yet", () => {
    expect(resolveModelEntry(undefined)).toBeNull();
    expect(resolveModelEntry("deepinfra/openai/gpt-oss-20b" as never)).toBeNull();
    expect(createModeratorFromEnv(parseEnv({}))).toBeNull();
  });
});

describe("moderation env parsing (all optional, never fatal)", () => {
  it("defaults to observe with moderation off", () => {
    const env = parseEnv({});
    expect(env.MODERATION_MODEL_T1).toBeUndefined();
    expect(moderationModeOf(env)).toBe("observe");
    expect(moderationBudgetUsdOf(env)).toBeNull();
  });

  it("reads enforce and a valid budget; invalid values fall back", () => {
    const on = parseEnv({
      MODERATION_MODEL_T1: "deepinfra/openai/gpt-oss-20b",
      MODERATION_MODE: "enforce",
      MODERATION_MONTHLY_BUDGET_USD: "25.50",
    });
    expect(moderationModeOf(on)).toBe("enforce");
    expect(moderationBudgetUsdOf(on)).toBe(25.5);

    const bad = parseEnv({
      MODERATION_MODE: "loud",
      MODERATION_MONTHLY_BUDGET_USD: "soon",
    });
    expect(moderationModeOf(bad)).toBe("observe");
    expect(moderationBudgetUsdOf(bad)).toBeNull();
  });
});
