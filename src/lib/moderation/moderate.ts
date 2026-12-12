// AI moderation contract (plan 20, WP-A): types, enums and constants
// only, plus compile-able stubs WP-B replaces in the logic half of this
// file. No vendor is chosen in code (M11): production calls go through
// the `models.ts` registry behind `Moderator`; tests and the simulator
// inject fakes through the same interface.

export const TIER1_VERDICTS = ["pass", "hold", "reject"] as const;
export type Tier1Verdict = (typeof TIER1_VERDICTS)[number];

export const TIER1_REASONS = [
  "sincere",
  "genuine-writing",
  "experimental-form",
  "other-language",
  "keyboard-mash",
  "spam",
  "derail",
  "hate-as-point",
  "near-duplicate",
  "prompt-injection",
  "troll-disguised-as-effort",
  "graphic-sexual",
  "legal-floor",
  "borderline",
] as const;
export type Tier1Reason = (typeof TIER1_REASONS)[number];

/** Tier-2 reasons add `refusal`; `borderline` is tier-1-hold-only. */
export const TIER2_REASONS = [
  ...TIER1_REASONS.filter((reason) => reason !== "borderline"),
  "refusal",
] as const;
export type Tier2Reason = (typeof TIER2_REASONS)[number];

export const TIER2_VERDICTS = ["keep", "hide", "refusal"] as const;
export type Tier2Verdict = (typeof TIER2_VERDICTS)[number];

export type Tier1Result = {
  verdict: Tier1Verdict;
  reason: Tier1Reason;
  confidence: number; // 0..1, model-reported
};

export type Tier1Input = {
  candidateText: string;
  previousText: string | null; // immediately previous visible stitch, or null
  sameHandAsPrevious: boolean;
  form: string; // public thread form; "fragment" for an opening
  opening?: { title: string | null; tags: string[] }; // openings only
};

export type Tier2Result = {
  verdict: Tier2Verdict;
  reason: Tier2Reason;
  confidence: number; // 0..1, model-reported
  // Steward-only queue text (one plain sentence, no stitch quotation
  // beyond a few words, no writer guessing); never shown to the writer.
  note: string;
};

export type Tier2Input = {
  candidateText: string;
  // Visible thread stitches in seq order, hand numbers by first
  // appearance (1-based); hidden stitches excluded (plan 20 payload).
  thread: { hand: number; text: string }[];
  form: string;
  priorTier1: Tier1Result | null;
  // Highest reporter weight tier plus the capped established-equivalent
  // weight count — never reporter identity or a raw inflatable count.
  reportSummary: { highestTier: string; weightedCount: number } | null;
};

export type Moderator = {
  tier1(input: Tier1Input): Promise<Tier1Result>;
  tier2(input: Tier2Input): Promise<Tier2Result>;
};

/**
 * Registry ids (M11), e.g. `deepinfra/openai/gpt-oss-20b`,
 * `anthropic/claude-haiku-5-5`, `openai/gpt-6-luna`,
 * `mistral/mistral-small-2603`, `meta/muse-ember-1.1`,
 * `groq/openai/gpt-oss-safeguard-20b`, `anthropic/claude-sonnet-5-5`.
 * A branded string, not a closed union: eval may name candidates the
 * production registry has not adopted. WP-B's `models.ts` maps each id
 * to a factory + shaping and refuses unknown ids.
 */
export type ModelId = string & { readonly modelId: unique symbol };

export const MODERATION_MODES = ["observe", "enforce"] as const;
export type ModerationMode = (typeof MODERATION_MODES)[number];

/** Token counts only; the closed shape stored on verdict rows. */
export type Usage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
};

/** Server-owned routing outcome, richer than the model verdict. */
export const DISPOSITIONS = [
  "pass",
  "hold",
  "reject",
  "quarantine",
  "unavailable",
  "over-cap",
  "cached-pass",
  "cached-reject",
] as const;
export type Disposition = (typeof DISPOSITIONS)[number];

export const REPEAT_BUCKETS = ["exact", "near", "none"] as const;
export type RepeatBucket = (typeof REPEAT_BUCKETS)[number];

/** Deterministic screen outcomes passed to the wrapper (no text). */
export type ScreenFlags = {
  mash: boolean;
  spam: boolean;
  legal: boolean;
  repeatBucket: RepeatBucket;
};

export const REVIEW_SOURCES = [
  "hold",
  "fail-open",
  "sample",
  "report",
  "second-read",
] as const;
export type ReviewSource = (typeof REVIEW_SOURCES)[number];

export const REVIEW_STATUSES = [
  "pending",
  "processing",
  "done",
  "failed",
  "dead",
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Bell categories for AI hides (plan 20 writer copy). */
export const MODERATION_CATEGORIES = [
  "legal-dox",
  "legal-threat",
  "legal-minor",
  "legal-harassment",
  "spam-repeat",
  "not-writing",
  "graphic",
  "second-read-kept",
] as const;
export type ModerationCategory = (typeof MODERATION_CATEGORIES)[number];

/** A reject needs confidence at or above this, plus corroboration (M2). */
export const REJECT_CONFIDENCE_MIN = 0.9;

/** Tier-1 model-call budget at write time (binding, M2/M5). */
export const TIER1_TIMEOUT_MS = 2_500;

/** Tier-2 model-call budget (async review). */
export const TIER2_TIMEOUT_MS = 30_000;

/** Tier-2 drain ceiling per invocation (M5). */
export const REVIEW_BATCH_MAX = 20;

/** Near-duplicate corroboration threshold (M13.2: trigram >= 0.9). */
export const REPEAT_NEAR_THRESHOLD = 0.9;

/**
 * STUB (WP-A): deterministic pass-everything moderator so WP-C/D/E code
 * compiles and runs against the frozen interface before WP-B lands.
 * WP-B replaces the logic half of this file; the simulator ships its
 * own fake in `src/sim/moderator.ts` (WP-E).
 */
export const stubModerator: Moderator = {
  async tier1(): Promise<Tier1Result> {
    return { verdict: "pass", reason: "sincere", confidence: 1 };
  },
  async tier2(): Promise<Tier2Result> {
    return { verdict: "keep", reason: "sincere", confidence: 1, note: "stub keep." };
  },
};

/**
 * STUB (WP-A): fail-open disposition. WP-B fills the routing rules
 * (confidence floor, corroboration allowlist, quarantine, refusal and
 * timeout mapping) behind this signature.
 */
export async function moderateAtWrite(
  moderator: Moderator,
  input: Tier1Input,
): Promise<Disposition> {
  void moderator;
  void input;
  return "unavailable";
}
