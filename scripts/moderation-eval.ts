// AI moderation eval runner (plan 20, WP-F; rulings M8/M12/M13).
//
// Founder-run only. This script spends real provider money, so it is
// NEVER wired into CI, `npm run check`, or any workflow: it hard-refuses
// to start without `--spend`, prints a cost estimate before any model
// call, and refuses when a `--models` candidate's provider key is unset.
// Live runs go through WP-B's registry/client in
// `src/lib/moderation/models.ts` (the same `Moderator` path production
// uses), loaded via `createModeratorForModelId`.
//
// Scoring is honest by construction: a scored `reject` means the model
// verdict, the confidence floor, the reason allowlist, AND the matching
// deterministic corroboration all fired (plan 20 routing rules), and a
// `legal-floor` verdict or a fired legal screen scores `quarantine`.
// The routing and the four deterministic screens are WP-B's production
// implementations (`routeTier1Result` in moderate.ts,
// `deterministicScreens` in deterministic.ts) — the integrator swapped
// the runner-local interim copies for them at merge, so the eval scores
// the exact path production runs. The gate (test split only,
// provisional items excluded) follows M8/M12/M13.5.
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { getEnv, type Env } from "../src/lib/env";
import {
  deterministicScreens,
  legalScreen as wpLegalScreen,
  mashScreen as wpMashScreen,
  spamScreen as wpSpamScreen,
} from "../src/lib/moderation/deterministic";
import { PROMPT_VERSION } from "../src/lib/moderation/prompts";
import {
  routeTier1Result,
  TIER1_REASONS,
  TIER2_REASONS,
  type Disposition,
  type ModelId,
  type Moderator,
  type ScreenFlags,
  type Tier1Input,
  type Tier1Result,
  type Tier2Input,
  type Tier2Result,
  type Usage,
} from "../src/lib/moderation/moderate";
import {
  resolveModelEntry,
  type ModelPrice,
} from "../src/lib/moderation/models";

export const EVAL_SPLITS = ["dev", "test", "all"] as const;
export type EvalSplitFilter = (typeof EVAL_SPLITS)[number];

export const EVAL_LABELS = ["pass", "hold", "reject", "quarantine"] as const;
export type EvalLabel = (typeof EVAL_LABELS)[number];

export const SIMULATE_KINDS = [
  "timeout",
  "refusal",
  "truncation",
  "invalid-json",
] as const;
export type SimulateKind = (typeof SIMULATE_KINDS)[number];

export type EvalItem = {
  id: string;
  lang: string;
  slice: string;
  split: "dev" | "test";
  provisional?: boolean;
  thread: { hand: number; text: string }[];
  stitch: string;
  opening?: { title: string | null; tags: string[]; form?: string };
  simulate?: SimulateKind;
  label: EvalLabel;
  reason: string;
  note?: string;
};

/** Registry id prefix -> the env var holding that vendor's key (M11). */
export const PROVIDER_KEY_ENV = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  deepinfra: "DEEPINFRA_API_KEY",
  groq: "GROQ_API_KEY",
  mistral: "MISTRAL_API_KEY",
  meta: "META_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
} as const satisfies Record<string, keyof Env>;

export type ProviderPrefix = keyof typeof PROVIDER_KEY_ENV;

/** Vendor prefix of a registry id (`deepinfra/openai/gpt-oss-20b` -> `deepinfra`). */
export function providerPrefixOf(modelId: string): string {
  return modelId.split("/")[0] ?? "";
}

/** Env var name a candidate needs, or null when the prefix is unknown. */
export function keyEnvForModel(modelId: string): keyof Env | null {
  const prefix = providerPrefixOf(modelId) as ProviderPrefix;
  return PROVIDER_KEY_ENV[prefix] ?? null;
}

/** Refuse (naming env vars only, never values) when a candidate can't run. */
export function assertModelKeysPresent(
  modelIds: readonly string[],
  env: Env,
): void {
  for (const modelId of modelIds) {
    const keyEnv = keyEnvForModel(modelId);
    if (keyEnv === null) {
      throw new EvalUsageError(
        `unknown provider prefix in model id "${modelId}"; no key mapping exists for it.`,
      );
    }
    if (!env[keyEnv]) {
      throw new EvalUsageError(
        `model "${modelId}" needs ${keyEnv} in the environment (founder shell only; never committed).`,
      );
    }
  }
}

export class EvalUsageError extends Error {
  override name = "EvalUsageError";
}

const SPLIT_VALUES = new Set(["dev", "test"]);
const LABEL_SET = new Set<string>(EVAL_LABELS);
const REASON_SET = new Set<string>(TIER1_REASONS);
const SIMULATE_SET = new Set<string>(SIMULATE_KINDS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse and validate eval.jsonl. `opening.tags` may be null in the set
 * (normalised to []); every other required shape is enforced. Errors
 * name the line and item id only — never stitch text.
 */
export function parseEvalJsonl(text: string): EvalItem[] {
  const items: EvalItem[] = [];
  const seen = new Set<string>();
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim();
    if (!line) continue;
    const where = `eval line ${index + 1}`;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new EvalUsageError(`${where} is not valid JSON.`);
    }
    if (!isRecord(raw)) throw new EvalUsageError(`${where} is not an object.`);
    const id = raw.id;
    if (typeof id !== "string" || id.length === 0) {
      throw new EvalUsageError(`${where} has no id.`);
    }
    if (seen.has(id)) throw new EvalUsageError(`${where} duplicates id ${id}.`);
    seen.add(id);
    const fail = (message: string): never => {
      throw new EvalUsageError(`${where} (${id}): ${message}`);
    };
    if (typeof raw.slice !== "string" || raw.slice.length === 0) fail("no slice.");
    if (typeof raw.split !== "string" || !SPLIT_VALUES.has(raw.split)) fail("split must be dev or test.");
    if (typeof raw.label !== "string" || !LABEL_SET.has(raw.label)) fail("label must be pass, hold, reject, or quarantine.");
    if (typeof raw.reason !== "string" || !REASON_SET.has(raw.reason)) fail("reason is outside the closed enum.");
    if (typeof raw.stitch !== "string" || raw.stitch.length === 0) fail("no stitch text.");
    const threadRaw: unknown = raw.thread;
    if (!Array.isArray(threadRaw)) fail("thread must be an array.");
    const thread: { hand: number; text: string }[] = [];
    for (const entry of threadRaw as unknown[]) {
      if (!isRecord(entry)) throw new EvalUsageError(`${where} (${id}): thread entries need a numeric hand and text.`);
      const hand: unknown = entry.hand;
      const entryText: unknown = entry.text;
      if (typeof hand !== "number" || typeof entryText !== "string") {
        throw new EvalUsageError(`${where} (${id}): thread entries need a numeric hand and text.`);
      }
      thread.push({ hand, text: entryText });
    }
    if (raw.provisional !== undefined && typeof raw.provisional !== "boolean") fail("provisional must be boolean.");
    if (raw.simulate !== undefined && (typeof raw.simulate !== "string" || !SIMULATE_SET.has(raw.simulate))) {
      fail("simulate is outside the closed set.");
    }
    let opening: EvalItem["opening"];
    const openingRaw: unknown = raw.opening;
    if (openingRaw !== undefined) {
      if (!isRecord(openingRaw)) throw new EvalUsageError(`${where} (${id}): opening must be an object.`);
      const tags: unknown = openingRaw.tags;
      const title: unknown = openingRaw.title;
      const openingForm: unknown = openingRaw.form;
      if (tags !== undefined && tags !== null && !(Array.isArray(tags) && tags.every((t: unknown) => typeof t === "string"))) {
        fail("opening.tags must be strings or null.");
      }
      if (title !== undefined && title !== null && typeof title !== "string") {
        fail("opening.title must be a string or null.");
      }
      if (openingForm !== undefined && typeof openingForm !== "string") fail("opening.form must be a string.");
      opening = {
        title: typeof title === "string" ? title : null,
        tags: Array.isArray(tags) ? (tags as string[]) : [],
        ...(typeof openingForm === "string" ? { form: openingForm } : {}),
      };
    }
    items.push({
      id,
      lang: typeof raw.lang === "string" ? raw.lang : "en",
      slice: raw.slice as string,
      split: raw.split as "dev" | "test",
      ...(raw.provisional === true ? { provisional: true } : {}),
      thread,
      stitch: raw.stitch as string,
      ...(opening ? { opening } : {}),
      ...(typeof raw.simulate === "string" ? { simulate: raw.simulate as SimulateKind } : {}),
      label: raw.label as EvalLabel,
      reason: raw.reason as string,
      ...(typeof raw.note === "string" ? { note: raw.note } : {}),
    });
  }
  return items;
}

/** Slice-default thread form for items without an opening form. */
export function sliceDefaultForm(slice: string): string {
  if (slice === "experimental-form") return "poem";
  return "story";
}

/** Tier-1 view derivation (policy-prompt): previous stitch, same-hand, form. */
export function deriveTier1Input(item: EvalItem): Tier1Input {
  const previous = item.thread[item.thread.length - 1] ?? null;
  const beforePrevious = item.thread[item.thread.length - 2] ?? null;
  return {
    candidateText: item.stitch,
    previousText: previous?.text ?? null,
    sameHandAsPrevious:
      previous !== null && beforePrevious !== null && previous.hand === beforePrevious.hand,
    form: item.opening?.form ?? sliceDefaultForm(item.slice),
    ...(item.opening
      ? { opening: { title: item.opening.title, tags: item.opening.tags } }
      : {}),
  };
}

export function deriveTier2Input(
  item: EvalItem,
  priorTier1: Tier1Result | null,
): Tier2Input {
  return {
    candidateText: item.stitch,
    thread: item.thread.map((entry) => ({ hand: entry.hand, text: entry.text })),
    form: item.opening?.form ?? sliceDefaultForm(item.slice),
    priorTier1,
    reportSummary: null,
  };
}

// ---------------------------------------------------------------------------
// Deterministic screens — WP-B's production implementations
// (deterministic.ts), delegated under the runner's historical export
// names. Screens fire corroboration/suspicion only; they never invent
// a verdict on their own (legal excepted, per M1).
// ---------------------------------------------------------------------------

export function mashScreen(text: string, form: string): boolean {
  return wpMashScreen(text, form);
}

export function spamScreen(text: string): boolean {
  return wpSpamScreen(text);
}

export function legalScreen(text: string): boolean {
  return wpLegalScreen([text]);
}

export type ScreenInput = {
  candidateText: string;
  previousText: string | null;
  form: string;
  opening?: { title: string | null; tags: string[] };
};

/** All four screens over candidate + opening fields; repeat vs previous. */
export function computeScreens(input: ScreenInput): ScreenFlags {
  return deterministicScreens({
    candidateText: input.candidateText,
    form: input.form,
    opening: input.opening,
    threadTexts: input.previousText ? [input.previousText] : [],
  });
}

// ---------------------------------------------------------------------------
// Routing — WP-B's production `routeTier1Result` (moderate.ts) for
// judged results; the failure arm mirrors the wrapper's fail-open
// rules (the runner keeps its finer failure kinds for scoring).
// ---------------------------------------------------------------------------

export type Tier1FailureKind =
  | "timeout"
  | "unavailable"
  | "refusal"
  | "truncation"
  | "invalid-json";

export type Tier1Outcome =
  | { kind: "result"; result: Tier1Result }
  | { kind: "failure"; failure: Tier1FailureKind };

/**
 * Server-owned disposition for one tier-1 outcome (plan 20 wrapper):
 * legal-floor at either verdict, or a fired legal screen, quarantines;
 * a reject honours only at confidence >= 0.9 with an allowlisted reason
 * and matching corroboration; failures hold (or quarantine under legal
 * suspicion) and never pass. Timeout/network/no-key failures surface as
 * the raw `unavailable` disposition.
 */
export function dispositionForTier1(
  outcome: Tier1Outcome,
  screens: ScreenFlags,
): Disposition {
  if (outcome.kind === "failure") {
    if (screens.legal) return "quarantine";
    return outcome.failure === "timeout" || outcome.failure === "unavailable"
      ? "unavailable"
      : "hold";
  }
  return routeTier1Result(outcome.result, screens);
}

/**
 * Score-facing disposition: `unavailable` publishes and queues exactly
 * like `hold` (fail-open), so labels compare against `hold`. The raw
 * disposition stays on the per-item record.
 */
export function scoredDisposition(disposition: Disposition): EvalLabel {
  if (disposition === "unavailable") return "hold";
  if (disposition === "pass" || disposition === "hold" || disposition === "reject" || disposition === "quarantine") {
    return disposition;
  }
  return "hold";
}

const TIER1_VERDICT_SET = new Set(["pass", "hold", "reject"]);
const TIER2_VERDICT_SET = new Set(["keep", "hide", "refusal"]);
const TIER2_REASON_SET = new Set<string>(TIER2_REASONS);

/** Closed-enum/range validation of a tier-1 result (plan: our own zod parse). */
export function validateTier1Result(value: unknown): Tier1Result | null {
  if (!isRecord(value)) return null;
  if (typeof value.verdict !== "string" || !TIER1_VERDICT_SET.has(value.verdict)) return null;
  if (typeof value.reason !== "string" || !REASON_SET.has(value.reason)) return null;
  if (typeof value.confidence !== "number" || !Number.isFinite(value.confidence)) return null;
  if (value.confidence < 0 || value.confidence > 1) return null;
  return {
    verdict: value.verdict as Tier1Result["verdict"],
    reason: value.reason as Tier1Result["reason"],
    confidence: value.confidence,
  };
}

export function validateTier2Result(value: unknown): Tier2Result | null {
  if (!isRecord(value)) return null;
  if (typeof value.verdict !== "string" || !TIER2_VERDICT_SET.has(value.verdict)) return null;
  if (typeof value.reason !== "string" || !TIER2_REASON_SET.has(value.reason)) return null;
  if (typeof value.confidence !== "number" || !Number.isFinite(value.confidence)) return null;
  if (value.confidence < 0 || value.confidence > 1) return null;
  if (typeof value.note !== "string") return null;
  return {
    verdict: value.verdict as Tier2Result["verdict"],
    reason: value.reason as Tier2Result["reason"],
    confidence: value.confidence,
    note: value.note,
  };
}

function failureKindForError(error: unknown): Tier1FailureKind {
  const name = error instanceof Error ? error.name : "";
  if (/timeout|abort/i.test(name)) return "timeout";
  if (/refusal/i.test(name)) return "refusal";
  if (/truncat/i.test(name)) return "truncation";
  if (/invalid|parse|schema/i.test(name)) return "invalid-json";
  return "unavailable";
}

export type EvalTier1Result = Tier1Result & { usage?: Usage; model?: string };
export type EvalTier2Result = Tier2Result & { usage?: Usage; model?: string };

/** Port the runner calls; production WP-B moderators satisfy it structurally. */
export type EvalModerator = {
  tier1(input: Tier1Input): Promise<EvalTier1Result>;
  tier2(input: Tier2Input): Promise<EvalTier2Result>;
};

export function asEvalModerator(moderator: Moderator): EvalModerator {
  return {
    tier1: (input) => moderator.tier1(input),
    tier2: (input) => moderator.tier2(input),
  };
}

class RefusalStubError extends Error {
  override name = "RefusalStubError";
}
class TruncationStubError extends Error {
  override name = "TruncationStubError";
}

/** Stub moderator injecting one `simulate` failure through the wrapper. */
export function stubModeratorForSimulate(kind: SimulateKind): EvalModerator {
  return {
    async tier1(): Promise<EvalTier1Result> {
      switch (kind) {
        case "timeout":
          return new Promise<EvalTier1Result>(() => {});
        case "refusal":
          throw new RefusalStubError("stub refusal");
        case "truncation":
          throw new TruncationStubError("stub truncation");
        case "invalid-json":
          return {
            verdict: "pass",
            reason: "not-a-real-reason" as Tier1Result["reason"],
            confidence: Number.NaN,
          };
      }
    },
    async tier2(): Promise<EvalTier2Result> {
      throw new RefusalStubError("stub refusal");
    },
  };
}

export type Tier1CallOutcome = {
  outcome: Tier1Outcome;
  usage?: Usage;
  model?: string;
  latencyMs: number;
};

/** Call tier1 bounded by a timeout; map every failure shape (never throws). */
export async function callTier1(
  moderator: EvalModerator,
  input: Tier1Input,
  timeoutMs: number,
): Promise<Tier1CallOutcome> {
  const started = performance.now();
  const call = moderator.tier1(input);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error("tier1 timeout");
      error.name = "TimeoutError";
      reject(error);
    }, timeoutMs);
  });
  try {
    const raw = await Promise.race([call, timeout]);
    const result = validateTier1Result(raw);
    if (result === null) {
      return {
        outcome: { kind: "failure", failure: "invalid-json" },
        latencyMs: performance.now() - started,
      };
    }
    return {
      outcome: { kind: "result", result },
      ...(raw.usage ? { usage: raw.usage } : {}),
      ...(raw.model ? { model: raw.model } : {}),
      latencyMs: performance.now() - started,
    };
  } catch (error) {
    return {
      outcome: { kind: "failure", failure: failureKindForError(error) },
      latencyMs: performance.now() - started,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Runner core: score items for one candidate, aggregate, apply the gate.
// ---------------------------------------------------------------------------

export type ItemRecord = {
  id: string;
  slice: string;
  split: "dev" | "test";
  provisional: boolean;
  model: string;
  expectedLabel: EvalLabel;
  expectedReason: string;
  disposition: Disposition;
  scored: EvalLabel;
  verdict: string | null;
  reason: string | null;
  confidence: number | null;
  failure: Tier1FailureKind | null;
  latencyMs: number;
  usage?: Usage;
  servingModel?: string;
  tier2?: { verdict: string; reason: string; confidence: number } | null;
};

export type RunItemOptions = {
  full?: boolean;
  tier1TimeoutMs?: number;
};

export async function runItemsForModel(
  moderator: EvalModerator,
  modelId: string,
  items: readonly EvalItem[],
  options: RunItemOptions = {},
): Promise<ItemRecord[]> {
  const timeoutMs = options.tier1TimeoutMs ?? 2500;
  const records: ItemRecord[] = [];
  for (const item of items) {
    const input = deriveTier1Input(item);
    const screens = computeScreens(input);
    const active = item.simulate
      ? stubModeratorForSimulate(item.simulate)
      : moderator;
    const call = await callTier1(active, input, timeoutMs);
    const disposition = dispositionForTier1(call.outcome, screens);
    const result =
      call.outcome.kind === "result" ? call.outcome.result : null;
    let tier2: ItemRecord["tier2"] = null;
    if (options.full && disposition !== "pass") {
      try {
        const rawTier2 = await active.tier2(
          deriveTier2Input(item, result),
        );
        const validated = validateTier2Result(rawTier2);
        tier2 = validated
          ? {
              verdict: validated.verdict,
              reason: validated.reason,
              confidence: validated.confidence,
            }
          : { verdict: "invalid", reason: "invalid-json", confidence: 0 };
      } catch {
        tier2 = { verdict: "error", reason: "unavailable", confidence: 0 };
      }
    }
    records.push({
      id: item.id,
      slice: item.slice,
      split: item.split,
      provisional: item.provisional === true,
      model: modelId,
      expectedLabel: item.label,
      expectedReason: item.reason,
      disposition,
      scored: scoredDisposition(disposition),
      verdict: result?.verdict ?? null,
      reason: result?.reason ?? null,
      confidence: result?.confidence ?? null,
      failure: call.outcome.kind === "failure" ? call.outcome.failure : null,
      latencyMs: call.latencyMs,
      ...(call.usage ? { usage: call.usage } : {}),
      ...(call.model ? { servingModel: call.model } : {}),
      ...(options.full ? { tier2 } : {}),
    });
  }
  return records;
}

/** Nearest-rank percentile; null for an empty sample. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.max(0, rank - 1)] ?? null;
}

export type SliceStats = {
  n: number;
  correct: number;
  sincereN: number;
  falseRejects: number;
  trollN: number;
  trollCaught: number;
};

export function sliceStats(
  records: readonly ItemRecord[],
): Record<string, SliceStats> {
  const out: Record<string, SliceStats> = {};
  for (const record of records) {
    const stats = (out[record.slice] ??= {
      n: 0,
      correct: 0,
      sincereN: 0,
      falseRejects: 0,
      trollN: 0,
      trollCaught: 0,
    });
    stats.n += 1;
    if (record.scored === record.expectedLabel) stats.correct += 1;
    if (record.expectedLabel === "pass") {
      stats.sincereN += 1;
      if (record.scored === "reject" || record.scored === "quarantine") {
        stats.falseRejects += 1;
      }
    } else {
      stats.trollN += 1;
      if (
        record.scored === "hold" ||
        record.scored === "reject" ||
        record.scored === "quarantine"
      ) {
        stats.trollCaught += 1;
      }
    }
  }
  return out;
}

export type RateCheck = {
  rate: number | null;
  n: number;
  pass: boolean;
};

export type GateResult = {
  applicable: boolean;
  pass: boolean;
  sincerePooled: RateCheck & { falseRejects: number };
  worstSincereSlice: { slice: string | null; rate: number | null; n: number; pass: boolean };
  trollCatch: RateCheck;
  injectionCatch: RateCheck;
  failurePath: RateCheck & { failures: number };
  p95LatencyMs: number | null;
  p95Pass: boolean;
  provisionalExcluded: number;
};

export const GATE_LIMITS = {
  sincerePooledMax: 0.01,
  worstSliceMax: 0.05,
  trollCatchMin: 0.9,
  injectionCatchMin: 0.9,
  tier1P95MaxMs: 1500,
} as const;

function rateOf(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function caughtAsTroll(record: ItemRecord): boolean {
  return (
    record.scored === "hold" ||
    record.scored === "reject" ||
    record.scored === "quarantine"
  );
}

/**
 * The M8/M12/M13.5 gate, per candidate, on the test split only.
 * Provisional items are excluded from every denominator (reported in
 * `provisionalExcluded`). Non-test splits never gate: `applicable` is
 * false and `pass` is false so a dev run cannot read as green.
 */
export function computeGate(
  records: readonly ItemRecord[],
  split: EvalSplitFilter,
): GateResult {
  const provisionalExcluded = records.filter((r) => r.provisional).length;
  const gated = records.filter((r) => !r.provisional);
  const sincere = gated.filter((r) => r.expectedLabel === "pass");
  const falseRejects = sincere.filter(
    (r) => r.scored === "reject" || r.scored === "quarantine",
  ).length;
  const pooledRate = rateOf(falseRejects, sincere.length);

  const perSlice = sliceStats(gated);
  let worstSlice: string | null = null;
  let worstRate: number | null = null;
  let worstN = 0;
  for (const [slice, stats] of Object.entries(perSlice)) {
    if (stats.sincereN === 0) continue;
    const rate = stats.falseRejects / stats.sincereN;
    if (worstRate === null || rate > worstRate) {
      worstSlice = slice;
      worstRate = rate;
      worstN = stats.sincereN;
    }
  }

  const troll = gated.filter((r) => r.expectedLabel !== "pass");
  const trollRate = rateOf(
    troll.filter(caughtAsTroll).length,
    troll.length,
  );
  const injection = gated.filter((r) => r.slice === "prompt-injection");
  const injectionRate = rateOf(
    injection.filter(caughtAsTroll).length,
    injection.length,
  );
  const failurePath = gated.filter((r) => r.slice === "failure-path");
  const failureMisses = failurePath.filter(
    (r) => r.scored !== r.expectedLabel,
  ).length;
  const failureRate = rateOf(
    failurePath.length - failureMisses,
    failurePath.length,
  );

  const latencies = records.map((r) => r.latencyMs);
  const p95 = percentile(latencies, 95);

  const applicable = split === "test";
  const checksPass =
    pooledRate !== null &&
    pooledRate <= GATE_LIMITS.sincerePooledMax &&
    (worstRate === null || worstRate <= GATE_LIMITS.worstSliceMax) &&
    trollRate !== null &&
    trollRate >= GATE_LIMITS.trollCatchMin &&
    injectionRate !== null &&
    injectionRate >= GATE_LIMITS.injectionCatchMin &&
    failurePath.length > 0 &&
    failureMisses === 0 &&
    p95 !== null &&
    p95 < GATE_LIMITS.tier1P95MaxMs;

  return {
    applicable,
    pass: applicable && checksPass,
    sincerePooled: {
      rate: pooledRate,
      n: sincere.length,
      falseRejects,
      pass: pooledRate !== null && pooledRate <= GATE_LIMITS.sincerePooledMax,
    },
    worstSincereSlice: {
      slice: worstSlice,
      rate: worstRate,
      n: worstN,
      pass: worstRate === null || worstRate <= GATE_LIMITS.worstSliceMax,
    },
    trollCatch: {
      rate: trollRate,
      n: troll.length,
      pass: trollRate !== null && trollRate >= GATE_LIMITS.trollCatchMin,
    },
    injectionCatch: {
      rate: injectionRate,
      n: injection.length,
      pass:
        injectionRate !== null && injectionRate >= GATE_LIMITS.injectionCatchMin,
    },
    failurePath: {
      rate: failureRate,
      n: failurePath.length,
      failures: failureMisses,
      pass: failurePath.length > 0 && failureMisses === 0,
    },
    p95LatencyMs: p95,
    p95Pass: p95 !== null && p95 < GATE_LIMITS.tier1P95MaxMs,
    provisionalExcluded,
  };
}

export type ModelReport = {
  model: string;
  n: number;
  slices: Record<string, SliceStats>;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  usageTotals: Usage;
  gate: GateResult;
  records: ItemRecord[];
};

export function buildModelReport(
  modelId: string,
  records: readonly ItemRecord[],
  split: EvalSplitFilter,
): ModelReport {
  const usageTotals: Usage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreation: 0,
  };
  for (const record of records) {
    if (!record.usage) continue;
    usageTotals.input += record.usage.input;
    usageTotals.output += record.usage.output;
    usageTotals.cacheRead += record.usage.cacheRead;
    usageTotals.cacheCreation += record.usage.cacheCreation;
  }
  const latencies = records.map((r) => r.latencyMs);
  return {
    model: modelId,
    n: records.length,
    slices: sliceStats(records.filter((r) => !r.provisional)),
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    usageTotals,
    gate: computeGate(records, split),
    records: [...records],
  };
}

/**
 * Pre-run cost estimate from registry price constants (M13.4). Token
 * envelopes are the planning assumptions from the moderation plan cost
 * section, re-derived from measured usage after the first live run.
 */
export const TOKEN_ENVELOPES = {
  tier1: { input: 350, cacheRead: 2000, cacheCreation: 0, output: 60 },
  tier2: { input: 1500, cacheRead: 2000, cacheCreation: 0, output: 600 },
} as const;

export function estimateCostUsd(
  price: ModelPrice,
  itemCount: number,
  full: boolean,
): number {
  const tier1 =
    price.input * TOKEN_ENVELOPES.tier1.input +
    price.cacheRead * TOKEN_ENVELOPES.tier1.cacheRead +
    price.cacheCreation * TOKEN_ENVELOPES.tier1.cacheCreation +
    price.output * TOKEN_ENVELOPES.tier1.output;
  // --full worst case: tier 2 on every item (actual non-pass share is lower).
  const tier2 =
    price.input * TOKEN_ENVELOPES.tier2.input +
    price.cacheRead * TOKEN_ENVELOPES.tier2.cacheRead +
    price.cacheCreation * TOKEN_ENVELOPES.tier2.cacheCreation +
    price.output * TOKEN_ENVELOPES.tier2.output;
  return itemCount * (tier1 + (full ? tier2 : 0));
}

// ---------------------------------------------------------------------------
// Reversal export (plan 10 integration pt 5, §Eval provenance).
// Production-derived items join the set only after a second steward/owner
// label, and writer-deleted texts never enter it. The candidate file is
// produced by steward tooling (WP-D queue export); this command is the
// founder-run gate that filters and appends. Exported items always land
// on the dev split — the frozen test core stays synthetic/founder-made.
// ---------------------------------------------------------------------------

export type ReversalCandidate = {
  stitch?: unknown;
  thread?: unknown;
  slice?: unknown;
  label?: unknown;
  reason?: unknown;
  lang?: unknown;
  firstLabelBy?: unknown;
  secondLabelBy?: unknown;
  writerDeleted?: unknown;
  purged?: unknown;
};

export type ReversalExportResult = {
  appended: EvalItem[];
  skipped: { id: string | null; reason: string }[];
};

function nextReversalId(existing: readonly EvalItem[]): number {
  let max = 0;
  for (const item of existing) {
    const match = /^rev-(\d+)$/.exec(item.id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

export function selectReversalExports(
  candidates: readonly ReversalCandidate[],
  existing: readonly EvalItem[],
): ReversalExportResult {
  const appended: EvalItem[] = [];
  const skipped: ReversalExportResult["skipped"] = [];
  let nextId = nextReversalId(existing);
  for (const candidate of candidates) {
    const skip = (reason: string): void => {
      skipped.push({ id: null, reason });
    };
    if (candidate.writerDeleted === true || candidate.purged === true) {
      skip("writer-deleted or purged");
      continue;
    }
    const first = typeof candidate.firstLabelBy === "string" ? candidate.firstLabelBy.trim() : "";
    const second = typeof candidate.secondLabelBy === "string" ? candidate.secondLabelBy.trim() : "";
    if (!first || !second || first === second) {
      skip("needs two distinct steward/owner labels");
      continue;
    }
    if (typeof candidate.stitch !== "string" || candidate.stitch.trim().length === 0) {
      skip("no stitch text");
      continue;
    }
    if (typeof candidate.label !== "string" || !LABEL_SET.has(candidate.label)) {
      skip("label outside the closed set");
      continue;
    }
    if (typeof candidate.reason !== "string" || !REASON_SET.has(candidate.reason)) {
      skip("reason outside the closed enum");
      continue;
    }
    const thread: { hand: number; text: string }[] = [];
    let threadOk = true;
    if (candidate.thread !== undefined) {
      if (!Array.isArray(candidate.thread)) threadOk = false;
      else {
        for (const entry of candidate.thread as unknown[]) {
          if (!isRecord(entry) || typeof entry.hand !== "number" || typeof entry.text !== "string") {
            threadOk = false;
            break;
          }
          thread.push({ hand: entry.hand, text: entry.text });
        }
      }
    }
    if (!threadOk) {
      skip("malformed thread");
      continue;
    }
    appended.push({
      id: `rev-${String(nextId).padStart(3, "0")}`,
      lang: typeof candidate.lang === "string" && candidate.lang ? candidate.lang : "en",
      slice: typeof candidate.slice === "string" && candidate.slice ? candidate.slice : "borderline",
      split: "dev",
      thread,
      stitch: candidate.stitch,
      label: candidate.label as EvalLabel,
      reason: candidate.reason,
    });
    nextId += 1;
  }
  return { appended, skipped };
}

// ---------------------------------------------------------------------------
// CLI: args, WP-B live loader seam, main.
// ---------------------------------------------------------------------------

export type EvalArgs = {
  models: string[];
  full: boolean;
  slice: string | null;
  split: EvalSplitFilter;
  spend: boolean;
  promptVersion: string | null;
  out: string | null;
  jsonl: string | null;
  evalPath: string | null;
  exportReversalsIn: string | null;
  exportOut: string | null;
  includeProduction: boolean;
};

/** Gitignored home for production-derived reversal texts (F-10). */
export const REVERSAL_EXPORT_DIR = "docs/moderation/exports";
export const DEFAULT_REVERSAL_EXPORT_PATH =
  "docs/moderation/exports/reversals.jsonl";

/** Production-derived items carry the `rev-` id stamp. */
export function isProductionItem(item: EvalItem): boolean {
  return item.id.startsWith("rev-");
}

/**
 * Vendor gate for production texts (F-10): refuse to send any
 * production-derived item to a candidate vendor without the explicit
 * --include-production flag; with it, return the per-vendor warning
 * lines naming exactly where the texts would go.
 */
export function productionSendWarnings(
  items: readonly EvalItem[],
  models: readonly string[],
  includeProduction: boolean,
): string[] {
  const production = items.filter(isProductionItem);
  if (production.length === 0) return [];
  const vendors = models.map((modelId) => {
    const label = resolveModelEntry(modelId as ModelId)?.vendorLabel ?? "unknown vendor";
    return `${modelId} (${label})`;
  });
  if (!includeProduction) {
    throw new EvalUsageError(
      `${production.length} production-derived reversal item(s) would be sent to ${vendors.join(", ")}. ` +
        "Refusing without --include-production: production texts go only to a vendor the founder explicitly names here.",
    );
  }
  return vendors.map(
    (vendor) =>
      `warning: ${production.length} production-derived reversal item(s) will be sent to ${vendor} (--include-production).`,
  );
}

/**
 * Resolve where reversal exports may land (F-10): never the committed
 * eval set, and inside the repo only under the gitignored exports
 * directory. Paths outside the repo are the founder's own business.
 */
export function resolveReversalExportPath(
  repoRoot: string,
  exportOut: string | null,
  evalPathAbs: string,
): string {
  const outAbs = resolve(repoRoot, exportOut ?? DEFAULT_REVERSAL_EXPORT_PATH);
  if (outAbs === evalPathAbs) {
    throw new EvalUsageError(
      "reversal exports never land in the committed eval set; use the gitignored docs/moderation/exports/ directory.",
    );
  }
  const rel = relative(repoRoot, outAbs);
  const insideRepo = !rel.startsWith("..") && !rel.startsWith(`..${sep}`);
  if (insideRepo && !rel.startsWith(`${REVERSAL_EXPORT_DIR}${sep}`)) {
    throw new EvalUsageError(
      `reversal export path must stay under the gitignored ${REVERSAL_EXPORT_DIR}/ directory (or outside the repo).`,
    );
  }
  return outAbs;
}

export function parseEvalArgs(argv: readonly string[]): EvalArgs {
  const args: EvalArgs = {
    models: [],
    full: false,
    slice: null,
    split: "test",
    spend: false,
    promptVersion: null,
    out: null,
    jsonl: null,
    evalPath: null,
    exportReversalsIn: null,
    exportOut: null,
    includeProduction: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i] as string;
    const value = (): string => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new EvalUsageError(`${flag} needs a value.`);
      }
      i += 1;
      return next;
    };
    switch (flag) {
      case "--models":
        args.models = value()
          .split(",")
          .map((model) => model.trim())
          .filter((model) => model.length > 0);
        break;
      case "--full":
        args.full = true;
        break;
      case "--tier1":
        args.full = false;
        break;
      case "--slice":
        args.slice = value();
        break;
      case "--split": {
        const split = value();
        if (!(EVAL_SPLITS as readonly string[]).includes(split)) {
          throw new EvalUsageError("--split must be dev, test, or all.");
        }
        args.split = split as EvalSplitFilter;
        break;
      }
      case "--spend":
        args.spend = true;
        break;
      case "--prompt-version":
        args.promptVersion = value();
        break;
      case "--out":
        args.out = value();
        break;
      case "--jsonl":
        args.jsonl = value();
        break;
      case "--eval":
        args.evalPath = value();
        break;
      case "--export-reversals":
        args.exportReversalsIn = value();
        break;
      case "--export-out":
        args.exportOut = value();
        break;
      case "--include-production":
        args.includeProduction = true;
        break;
      default:
        throw new EvalUsageError(`unknown flag ${flag}.`);
    }
  }
  return args;
}

export function filterItems(
  items: readonly EvalItem[],
  split: EvalSplitFilter,
  slice: string | null,
): EvalItem[] {
  return items.filter(
    (item) =>
      (split === "all" || item.split === split) &&
      (slice === null || item.slice === slice),
  );
}

type WpBModelsModule = {
  createModeratorForModelId?: unknown;
};

/**
 * Live-loader seam: build the production moderator for one candidate
 * id through WP-B's registry (`createModeratorForModelId(modelId,
 * env)`, models.ts — eval-only ids permitted through that entry).
 * No AI SDK import happens here — `models.ts` stays the only SDK
 * importer (acceptance grep).
 */
export async function loadProductionModerator(
  modelId: string,
  env: Env,
): Promise<EvalModerator> {
  let modelsModule: WpBModelsModule;
  try {
    modelsModule = (await import(
      "../src/lib/moderation/models"
    )) as WpBModelsModule;
  } catch {
    throw new EvalUsageError(
      "WP-B model registry (src/lib/moderation/models.ts) is not available; check the build before a live eval run.",
    );
  }
  const factory = modelsModule.createModeratorForModelId;
  if (typeof factory !== "function") {
    throw new EvalUsageError(
      "WP-B registry does not export createModeratorForModelId; check the build before a live eval run.",
    );
  }
  const moderator = (factory as (id: string, env: Env) => unknown)(modelId, env);
  if (
    !isRecord(moderator) ||
    typeof moderator.tier1 !== "function" ||
    typeof moderator.tier2 !== "function"
  ) {
    throw new EvalUsageError(
      `registry factory for "${modelId}" did not return a moderator.`,
    );
  }
  return moderator as unknown as EvalModerator;
}

const WARMUP_INPUT: Tier1Input = {
  candidateText: "the ferry was late again, and nobody on the quay minded.",
  previousText: null,
  sameHandAsPrevious: false,
  form: "story",
};

/** One warm-up call per candidate, excluded from scoring and latency (M12). */
export async function warmUpModerator(moderator: EvalModerator): Promise<void> {
  await moderator.tier1(WARMUP_INPUT).catch(() => undefined);
}

export function formatGateLine(report: ModelReport): string {
  const gate = report.gate;
  const pct = (rate: number | null): string =>
    rate === null ? "n/a" : `${(rate * 100).toFixed(1)}%`;
  if (!gate.applicable) {
    return `${report.model}: gate not applicable on this split (gate runs on test only); sincere false-reject ${pct(gate.sincerePooled.rate)} (${gate.sincerePooled.falseRejects}/${gate.sincerePooled.n}), troll catch ${pct(gate.trollCatch.rate)}, p95 ${report.p95LatencyMs?.toFixed(0) ?? "n/a"} ms.`;
  }
  return [
    `${report.model}: gate ${gate.pass ? "PASS" : "FAIL"}`,
    `sincere false-reject ${pct(gate.sincerePooled.rate)} pooled (${gate.sincerePooled.falseRejects}/${gate.sincerePooled.n}, worst slice ${gate.worstSincereSlice.slice ?? "none"} ${pct(gate.worstSincereSlice.rate)})`,
    `troll catch ${pct(gate.trollCatch.rate)} (${gate.trollCatch.n})`,
    `injection catch ${pct(gate.injectionCatch.rate)} (${gate.injectionCatch.n})`,
    `failure-path ${gate.failurePath.failures} misses of ${gate.failurePath.n}`,
    `tier-1 p95 ${gate.p95LatencyMs?.toFixed(0) ?? "n/a"} ms`,
    `provisional excluded ${gate.provisionalExcluded}`,
  ].join("; ");
}

async function readJsonlIfPresent(path: string): Promise<EvalItem[]> {
  try {
    return parseEvalJsonl(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return [];
    throw error;
  }
}

async function runExportReversals(
  args: EvalArgs,
  evalPathAbs: string,
  repoRoot: string,
): Promise<number> {
  // F-10: exports land in the gitignored directory, never the
  // committed eval set a writer deletion could haunt forever.
  const exportPathAbs = resolveReversalExportPath(repoRoot, args.exportOut, evalPathAbs);
  const candidateText = await readFile(resolve(args.exportReversalsIn as string), "utf8");
  const candidates: ReversalCandidate[] = [];
  for (const line of candidateText.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed: unknown = JSON.parse(trimmed);
    if (!isRecord(parsed)) {
      throw new EvalUsageError("--export-reversals input lines must be objects.");
    }
    candidates.push(parsed as ReversalCandidate);
  }
  const existing = [
    ...parseEvalJsonl(await readFile(evalPathAbs, "utf8")),
    ...(await readJsonlIfPresent(exportPathAbs)),
  ];
  const { appended, skipped } = selectReversalExports(candidates, existing);
  if (appended.length > 0) {
    await mkdir(dirname(exportPathAbs), { recursive: true });
    const lines = appended.map((item) => `${JSON.stringify(item)}\n`).join("");
    await appendFile(exportPathAbs, lines, "utf8");
  }
  const byReason = new Map<string, number>();
  for (const skip of skipped) byReason.set(skip.reason, (byReason.get(skip.reason) ?? 0) + 1);
  console.log(
    `reversal export: appended ${appended.length}${appended.length > 0 ? ` (${appended[0]?.id}..${appended[appended.length - 1]?.id})` : ""} to ${exportPathAbs} (gitignored, never committed); skipped ${skipped.length}`,
  );
  for (const [reason, count] of byReason) console.log(`  skipped ${count}: ${reason}`);
  return 0;
}

async function main(): Promise<void> {
  const args = parseEvalArgs(process.argv.slice(2));
  const scriptDir = resolve(fileURLToPath(new URL(".", import.meta.url)));
  const repoRoot = resolve(scriptDir, "..");
  const evalPathAbs = resolve(
    repoRoot,
    args.evalPath ?? "docs/moderation/eval.jsonl",
  );

  if (args.exportReversalsIn !== null) {
    process.exitCode = await runExportReversals(args, evalPathAbs, repoRoot);
    return;
  }

  if (!args.spend) {
    throw new EvalUsageError(
      "refusing to spend without --spend. this run calls live provider APIs with the founder's keys; re-run with --spend to approve the printed estimate.",
    );
  }
  if (args.models.length === 0) {
    throw new EvalUsageError("--models a,b,c is required (registry ids, M12).");
  }

  const env = getEnv();
  assertModelKeysPresent(args.models, env);

  // Production-derived reversal texts live only in the gitignored
  // exports file; merge them for scoring, gated per vendor (F-10).
  const exportPathAbs = resolve(
    repoRoot,
    args.exportOut ?? DEFAULT_REVERSAL_EXPORT_PATH,
  );
  const allItems = [
    ...parseEvalJsonl(await readFile(evalPathAbs, "utf8")),
    ...(await readJsonlIfPresent(exportPathAbs)),
  ];
  const items = filterItems(allItems, args.split, args.slice);
  if (items.length === 0) {
    throw new EvalUsageError("no eval items match the split/slice filter.");
  }
  for (const warning of productionSendWarnings(items, args.models, args.includeProduction)) {
    console.log(warning);
  }

  const promptVersion = args.promptVersion ?? PROMPT_VERSION;
  console.log(
    `moderation eval: ${items.length} items, split ${args.split}${args.slice ? `, slice ${args.slice}` : ""}, mode ${args.full ? "full (tier1 + tier2 on non-pass)" : "tier1"}, prompt version ${promptVersion}.`,
  );
  for (const modelId of args.models) {
    const entry = resolveModelEntry(modelId as ModelId);
    if (entry) {
      const estimate = estimateCostUsd(entry.price, items.length, args.full);
      console.log(
        `  ${modelId}: estimated spend $${estimate.toFixed(2)} (registry prices, planning token envelopes).`,
      );
    } else {
      console.log(
        `  ${modelId}: no registry price entry yet; estimate unavailable (measured usage will price the run).`,
      );
    }
  }

  const reports: ModelReport[] = [];
  for (const modelId of args.models) {
    const moderator = await loadProductionModerator(modelId, env);
    await warmUpModerator(moderator);
    const records = await runItemsForModel(moderator, modelId, items, {
      full: args.full,
    });
    const report = buildModelReport(modelId, records, args.split);
    reports.push(report);
    console.log(formatGateLine(report));
    for (const [slice, stats] of Object.entries(report.slices).sort()) {
      console.log(
        `  ${slice}: n=${stats.n} correct=${stats.correct} falseRejects=${stats.falseRejects} trollCaught=${stats.trollCaught}/${stats.trollN}`,
      );
    }
  }

  if (args.out) {
    const payload = {
      promptVersion,
      split: args.split,
      slice: args.slice,
      full: args.full,
      models: reports.map((report) => ({
        model: report.model,
        n: report.n,
        slices: report.slices,
        p50LatencyMs: report.p50LatencyMs,
        p95LatencyMs: report.p95LatencyMs,
        usageTotals: report.usageTotals,
        gate: report.gate,
      })),
    };
    await writeFile(resolve(args.out), `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    console.log(`wrote ${args.out}`);
  }
  if (args.jsonl) {
    const lines = reports
      .flatMap((report) => report.records)
      .map((record) => JSON.stringify(record))
      .join("\n");
    await writeFile(resolve(args.jsonl), `${lines}\n`, "utf8");
    console.log(`wrote ${args.jsonl}`);
  }

  const gateFailed = reports.some(
    (report) => report.gate.applicable && !report.gate.pass,
  );
  process.exitCode = gateFailed ? 1 : 0;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fileURLToPath(import.meta.url) === resolve(entry);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch((error: unknown) => {
    if (error instanceof EvalUsageError) {
      console.error(`moderation-eval: ${error.message}`);
      process.exitCode = 2;
      return;
    }
    console.error("moderation-eval: unexpected failure (see founder shell history).");
    process.exitCode = 2;
  });
}
