// Model registry and AI SDK client (plan 20, M11, WP-B). This is the
// ONLY module that imports `ai` or any `@ai-sdk/*` package, and the
// only place provider keys are read (from `getEnv()` values handed in
// by callers — never `process.env` here). No vendor is chosen in code:
// `MODERATION_MODEL_T1`/`MODERATION_MODEL_T2` name registry ids, and
// swapping a model is an env change plus redeploy. Tier 1 pins exactly
// one model — no cross-model fallback, here or in eval.
//
// No `server-only` import: vitest imports this module directly with
// stubbed transports (src/db/client.ts precedent from WP-A). Nothing in
// this module runs at import time; factories build lazily per call, so
// builds, tests, and the simulator import safely with no keys set.
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGroq } from "@ai-sdk/groq";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { Output, generateText, type LanguageModel } from "ai";
import { z } from "zod";
import type { Env } from "@/lib/env";
import {
  ModerationInvalidOutputError,
  ModerationRefusalError,
  ModerationUnavailableError,
  TIER1_REASONS,
  TIER1_TIMEOUT_MS,
  TIER1_VERDICTS,
  TIER2_REASONS,
  TIER2_TIMEOUT_MS,
  TIER2_REFUSAL_NOTE,
  TIER2_VERDICTS,
  buildModerationPayload,
  buildTier2ModerationPayload,
  classifyModerationFailure,
  validateTier1Result,
  validateTier2Result,
  type DetailedModerator,
  type JudgedTier1,
  type JudgedTier2,
  type ModelId,
  type Moderator,
  type Tier1Input,
  type Tier1Result,
  type Tier2Input,
  type Tier2Result,
  type Usage,
} from "./moderate";
import { TIER1_SYSTEM_PROMPT, TIER2_SYSTEM_PROMPT } from "./prompts";

export type ModelPrice = {
  /** USD per token. */
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
};

export type ModelVendor =
  | "anthropic"
  | "openai"
  | "mistral"
  | "groq"
  | "deepinfra"
  | "meta"
  | "openrouter";

export type ModelRegistryEntry = {
  /** Registry id as configured in MODERATION_MODEL_T1/T2. */
  id: ModelId;
  vendor: ModelVendor;
  /** Subprocessor display name for WP-F's registry-derived legal copy (M14). */
  vendorLabel: string;
  /** Provider-side model id passed to the vendor API. */
  modelId: string;
  /** Env name holding the provider key; read only in this module. */
  providerKeyEnv: string;
  price: ModelPrice;
  /** True when the vendor needs an explicit prompt-cache breakpoint. */
  cacheBreakpoint: boolean;
  /** Eval-only (OpenRouter): production construction refuses these ids. */
  evalOnly?: boolean;
  createModel: (apiKey: string, fetchFn?: typeof fetch) => LanguageModel;
  /** Per-vendor shaping (effort/reasoning) for one tier. */
  providerOptions: (tier: 1 | 2) => Parameters<typeof generateText>[0]["providerOptions"];
};

const perMTok = (input: number, cacheRead: number, cacheCreation: number, output: number): ModelPrice => ({
  input: input / 1_000_000,
  cacheRead: cacheRead / 1_000_000,
  cacheCreation: cacheCreation / 1_000_000,
  output: output / 1_000_000,
});

// Price constants are the vendor-research figures read 2026-12-12
// (docs/moderation/vendors labs.md/open.md tables), per million tokens.
// M13.4: re-derive from measured usage after the founder eval; until
// then the budget meter prices from these constants, never from plan
// text. Cache-creation rates are published only for Anthropic/OpenAI;
// elsewhere 0 (or the input rate for Mistral) is a stated assumption.
function anthropicEntry(id: string, modelId: string, price: ModelPrice): ModelRegistryEntry {
  return {
    id: id as ModelId,
    vendor: "anthropic",
    vendorLabel: "Anthropic",
    modelId,
    providerKeyEnv: "ANTHROPIC_API_KEY",
    price,
    cacheBreakpoint: true,
    createModel: (apiKey, fetchFn) =>
      createAnthropic({ apiKey, ...(fetchFn ? { fetch: fetchFn } : {}) })(modelId),
    providerOptions: (tier) =>
      tier === 1
        ? { anthropic: { thinking: { type: "disabled" }, effort: "low" } }
        : { anthropic: { effort: "medium" } },
  };
}

function openAiCompatibleEntry(
  id: string,
  vendor: ModelVendor,
  vendorLabel: string,
  modelId: string,
  baseURL: string,
  providerKeyEnv: string,
  price: ModelPrice,
  reasoning: boolean,
  supportsStructuredOutputs = false,
): ModelRegistryEntry {
  return {
    id: id as ModelId,
    vendor,
    vendorLabel,
    modelId,
    providerKeyEnv,
    price,
    cacheBreakpoint: false,
    createModel: (apiKey, fetchFn) =>
      createOpenAICompatible({
        name: vendor,
        baseURL,
        apiKey,
        supportsStructuredOutputs,
        ...(fetchFn ? { fetch: fetchFn } : {}),
      })(modelId),
    providerOptions: (tier) =>
      reasoning
        ? { [vendor]: { reasoningEffort: tier === 1 ? "low" : "medium" } }
        : undefined,
  };
}

/**
 * Meta Model API base URL for the openai-compatible Muse entry.
 * UNVERIFIED against a live call (no key exists in this environment):
 * the founder/eval run confirms it before `meta/muse-ember-1.1` is
 * configured; a wrong endpoint fails as transport-unavailable and the
 * house fails open, never to a substitute model.
 */
export const META_MODEL_BASE_URL = "https://api.meta.ai/v1";

const STATIC_ENTRIES: ModelRegistryEntry[] = [
  anthropicEntry(
    "anthropic/claude-haiku-5-5",
    "claude-haiku-5-5",
    perMTok(0.1, 0.01, 0.125, 0.5),
  ),
  anthropicEntry(
    "anthropic/claude-sonnet-5-5",
    "claude-sonnet-5-5",
    perMTok(2.0, 0.1, 2.5, 10),
  ),
  {
    id: "openai/gpt-6-luna" as ModelId,
    vendor: "openai",
    vendorLabel: "OpenAI",
    modelId: "gpt-6-luna",
    providerKeyEnv: "OPENAI_API_KEY",
    price: perMTok(0.1, 0.01, 0.125, 0.5),
    cacheBreakpoint: false,
    createModel: (apiKey, fetchFn) =>
      createOpenAI({ apiKey, ...(fetchFn ? { fetch: fetchFn } : {}) })("gpt-6-luna"),
    providerOptions: (tier) => ({
      openai: { reasoningEffort: tier === 1 ? "low" : "medium" },
    }),
  },
  {
    id: "mistral/mistral-small-2603" as ModelId,
    vendor: "mistral",
    vendorLabel: "Mistral",
    modelId: "mistral-small-2603",
    providerKeyEnv: "MISTRAL_API_KEY",
    price: perMTok(0.15, 0.015, 0.15, 0.6),
    cacheBreakpoint: false,
    createModel: (apiKey, fetchFn) =>
      createMistral({ apiKey, ...(fetchFn ? { fetch: fetchFn } : {}) })("mistral-small-2603"),
    providerOptions: () => undefined,
  },
  {
    id: "groq/openai/gpt-oss-safeguard-20b" as ModelId,
    vendor: "groq",
    vendorLabel: "Groq",
    modelId: "openai/gpt-oss-safeguard-20b",
    providerKeyEnv: "GROQ_API_KEY",
    price: perMTok(0.17, 0.09, 0, 0.36),
    cacheBreakpoint: false,
    createModel: (apiKey, fetchFn) =>
      createGroq({ apiKey, ...(fetchFn ? { fetch: fetchFn } : {}) })(
        "openai/gpt-oss-safeguard-20b",
      ),
    providerOptions: (tier) => ({
      groq: { reasoningEffort: tier === 1 ? "low" : "medium" },
    }),
  },
  // DeepInfra goes through openai-compatible, not @ai-sdk/deepinfra:
  // the pinned deepinfra provider (3.x) targets an older AI SDK major
  // than ai@7 (WP-A flagged this). DeepInfra model endpoints are
  // OpenAI-compatible at {baseURL}/openai per its provider docs; one
  // line in this table switches back if the first-party package aligns.
  openAiCompatibleEntry(
    "deepinfra/openai/gpt-oss-20b",
    "deepinfra",
    "DeepInfra",
    "openai/gpt-oss-20b",
    "https://api.deepinfra.com/v1/openai",
    "DEEPINFRA_API_KEY",
    perMTok(0.03, 0.015, 0, 0.14),
    true,
    true,
  ),
  openAiCompatibleEntry(
    "deepinfra/openai/gpt-oss-120b",
    "deepinfra",
    "DeepInfra",
    "openai/gpt-oss-120b",
    "https://api.deepinfra.com/v1/openai",
    "DEEPINFRA_API_KEY",
    perMTok(0.037, 0.019, 0, 0.17),
    true,
    true,
  ),
  openAiCompatibleEntry(
    "meta/muse-ember-1.1",
    "meta",
    "Meta",
    "muse-ember-1.1",
    META_MODEL_BASE_URL,
    "META_API_KEY",
    perMTok(0.07, 0.002, 0, 0.35),
    false,
    true,
  ),
];

/** Production registry (M11): every id env may name outside eval. */
export const MODEL_REGISTRY: ReadonlyMap<ModelId, ModelRegistryEntry> = new Map(
  STATIC_ENTRIES.map((entry) => [entry.id, entry]),
);

export const TIER1_CANDIDATE_IDS: readonly ModelId[] = [
  "deepinfra/openai/gpt-oss-20b" as ModelId,
  "meta/muse-ember-1.1" as ModelId,
  "anthropic/claude-haiku-5-5" as ModelId,
  "openai/gpt-6-luna" as ModelId,
  "mistral/mistral-small-2603" as ModelId,
];

export const TIER2_CANDIDATE_IDS: readonly ModelId[] = [
  "groq/openai/gpt-oss-safeguard-20b" as ModelId,
  "deepinfra/openai/gpt-oss-120b" as ModelId,
  "anthropic/claude-sonnet-5-5" as ModelId,
];

function openRouterEntry(id: ModelId): ModelRegistryEntry {
  const modelId = id.slice("openrouter/".length);
  return {
    id,
    vendor: "openrouter",
    vendorLabel: "OpenRouter",
    modelId,
    providerKeyEnv: "OPENROUTER_API_KEY",
    // Placeholder (per-model prices vary): the eval runner prints its
    // own estimate; production never resolves these ids.
    price: perMTok(0.1, 0.01, 0.125, 0.5),
    cacheBreakpoint: false,
    evalOnly: true,
    createModel: (apiKey, fetchFn) =>
      createOpenAICompatible({
        name: "openrouter",
        baseURL: "https://openrouter.ai/api/v1",
        apiKey,
        ...(fetchFn ? { fetch: fetchFn } : {}),
      })(modelId),
    providerOptions: () => undefined,
  };
}

/** Registry lookup by id; unknown ids return null (never a substitute). */
export function resolveModelEntry(
  id: ModelId | undefined,
): ModelRegistryEntry | null {
  if (!id) return null;
  const hit = MODEL_REGISTRY.get(id);
  if (hit) return hit;
  if (id.startsWith("openrouter/") && id.length > "openrouter/".length) {
    return openRouterEntry(id);
  }
  return null;
}

/** Subprocessor display name for a registry id (M14), or null if unknown. */
export function vendorLabelForModelId(id: ModelId | undefined): string | null {
  return resolveModelEntry(id)?.vendorLabel ?? null;
}

/** Unique vendor labels for the configured T1/T2 ids (WP-F legal copy). */
export function subprocessorNamesForEnv(env: Env): string[] {
  const labels: string[] = [];
  for (const raw of [env.MODERATION_MODEL_T1, env.MODERATION_MODEL_T2]) {
    const label = raw ? vendorLabelForModelId(raw as ModelId) : null;
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels;
}

/**
 * Map AI SDK usage onto the closed verdict-row shape (tokens only).
 * `input` is the UNCACHED portion (`noCacheTokens`): the SDK total
 * includes cache-read/write tokens, and the budget meter prices each
 * bucket at its own rate, so a total would double-count cached input.
 */
export function usageFromSdkUsage(usage: {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  inputTokenDetails?: {
    noCacheTokens?: number | undefined;
    cacheReadTokens?: number | undefined;
    cacheWriteTokens?: number | undefined;
  } | undefined;
}): Usage {
  return {
    input: usage.inputTokenDetails?.noCacheTokens ?? usage.inputTokens ?? 0,
    output: usage.outputTokens ?? 0,
    cacheRead: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    cacheCreation: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
  };
}

/** Estimated USD for one judged call from stored usage + registry prices. */
export function estimateCostUsd(
  usage: Usage,
  modelId: string,
): number | null {
  const entry = resolveModelEntry(modelId as ModelId);
  if (!entry) return null;
  const { price } = entry;
  return (
    usage.input * price.input +
    usage.output * price.output +
    usage.cacheRead * price.cacheRead +
    usage.cacheCreation * price.cacheCreation
  );
}

export type ModeratorFactoryDeps = {
  /** Stubbed transport for tests/eval plumbing; defaults to the real SDK call. */
  generateTextFn?: typeof generateText;
  /** Custom fetch handed to provider factories (stubbed HTTP in tests). */
  fetch?: typeof fetch;
  tier1TimeoutMs?: number;
  tier2TimeoutMs?: number;
  /** Permit `openrouter/*` ids (eval only; production stays refused). */
  allowEvalOnly?: boolean;
};

const tier1Schema = z.object({
  verdict: z.enum(TIER1_VERDICTS),
  reason: z.enum(TIER1_REASONS),
  confidence: z.number().min(0).max(1),
});

const tier2Schema = z.object({
  verdict: z.enum(TIER2_VERDICTS),
  reason: z.enum(TIER2_REASONS),
  confidence: z.number().min(0).max(1),
  note: z.string().max(1000),
});

// Structural payload envelopes (plan 20): product caps bound real
// payloads far below these; exceeding one fails to unavailable rather
// than truncating silently.
const TIER1_PAYLOAD_MAX_CHARS = 30_000;
const TIER2_PAYLOAD_MAX_CHARS = 60_000;
const TIER1_MAX_OUTPUT_TOKENS = 256;
const TIER2_MAX_OUTPUT_TOKENS = 2048;

function timeoutSignal(
  timeoutMs: number,
  outer?: AbortSignal,
): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  outer?.addEventListener("abort", onAbort, { once: true });
  if (outer?.aborted) controller.abort();
  return {
    signal: controller.signal,
    cancel: () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onAbort);
    },
  };
}

type CallSpec = {
  entry: ModelRegistryEntry;
  system: string;
  user: string;
  schema: typeof tier1Schema | typeof tier2Schema;
  maxOutputTokens: number;
  timeoutMs: number;
  maxRetries: number;
  tier: 1 | 2;
  signal?: AbortSignal;
};

async function callModel(
  env: Env,
  deps: ModeratorFactoryDeps,
  spec: CallSpec,
): Promise<{ object: unknown; model: string; providerModel: string | null; usage: Usage }> {
  const apiKey = env[spec.entry.providerKeyEnv as keyof Env] as string | undefined;
  if (!apiKey) throw new ModerationUnavailableError();
  const envelope =
    spec.tier === 1 ? TIER1_PAYLOAD_MAX_CHARS : TIER2_PAYLOAD_MAX_CHARS;
  if (spec.user.length > envelope) throw new ModerationUnavailableError();

  const model = spec.entry.createModel(apiKey, deps.fetch);
  const { signal, cancel } = timeoutSignal(spec.timeoutMs, spec.signal);
  // ai@7 prompt shaping: the system prefix rides the top-level `system`
  // option for every vendor (system-role messages in `messages` are
  // rejected); Anthropic carries its cache breakpoint on the system
  // part's providerOptions.
  const promptArgs = {
    system: spec.entry.cacheBreakpoint
      ? {
          role: "system" as const,
          content: spec.system,
          providerOptions: {
            anthropic: { cacheControl: { type: "ephemeral" } },
          },
        }
      : spec.system,
    messages: [{ role: "user" as const, content: spec.user }],
  };
  try {
    const generate = deps.generateTextFn ?? generateText;
    const result = await generate({
      model,
      output: Output.object({
        schema: spec.schema as typeof tier1Schema,
      }),
      ...promptArgs,
      maxOutputTokens: spec.maxOutputTokens,
      abortSignal: signal,
      maxRetries: spec.maxRetries,
      providerOptions: spec.entry.providerOptions(spec.tier),
    });
    if (result.finishReason === "content-filter") {
      throw new ModerationRefusalError();
    }
    if (result.finishReason === "length") {
      throw new ModerationInvalidOutputError();
    }
    return {
      object: result.output,
      // F-1: price and store by the configured registry id we called;
      // the vendor-reported id rides separately for audit.
      model: spec.entry.id,
      providerModel: result.response.modelId ?? null,
      usage: usageFromSdkUsage(result.usage),
    };
  } catch (error) {
    if (
      error instanceof ModerationRefusalError ||
      error instanceof ModerationInvalidOutputError ||
      error instanceof ModerationUnavailableError
    ) {
      throw error;
    }
    // Refusal/invalid keep their stable names for the wrapper; transport
    // failures pass through untouched (the wrapper classifies them
    // `unavailable` by the default arm, and the tier-2 worker retries).
    const kind = classifyModerationFailure(error);
    if (kind === "refusal") throw new ModerationRefusalError();
    if (kind === "invalid") throw new ModerationInvalidOutputError();
    throw error;
  } finally {
    cancel();
  }
}

function refusalTier2(model: string): JudgedTier2 {
  return {
    result: {
      verdict: "refusal",
      reason: "refusal",
      confidence: 0,
      note: TIER2_REFUSAL_NOTE,
    },
    model,
    providerModel: null,
    usage: null,
  };
}

function buildModerator(
  env: Env,
  tier1Id: string | undefined,
  tier2Id: string | undefined,
  deps: ModeratorFactoryDeps,
): DetailedModerator {
  const resolve = (raw: string | undefined): ModelRegistryEntry | null => {
    if (!raw) return null;
    const entry = resolveModelEntry(raw as ModelId);
    if (!entry) return null;
    if (entry.evalOnly && !deps.allowEvalOnly) return null;
    return entry;
  };

  const tier1Detailed = async (
    input: Tier1Input,
    signal?: AbortSignal,
  ): Promise<JudgedTier1> => {
    const entry = resolve(tier1Id);
    if (!entry) throw new ModerationUnavailableError();
    const { object, model, providerModel, usage } = await callModel(env, deps, {
      entry,
      system: TIER1_SYSTEM_PROMPT,
      user: buildModerationPayload(input),
      schema: tier1Schema,
      maxOutputTokens: TIER1_MAX_OUTPUT_TOKENS,
      timeoutMs: deps.tier1TimeoutMs ?? TIER1_TIMEOUT_MS,
      maxRetries: 0,
      tier: 1,
      signal,
    });
    if (!tier1Schema.safeParse(object).success) {
      throw new ModerationInvalidOutputError();
    }
    const result = validateTier1Result(object);
    if (!result) throw new ModerationInvalidOutputError();
    return { result, model, providerModel, usage };
  };

  const tier2Detailed = async (
    input: Tier2Input,
    signal?: AbortSignal,
  ): Promise<JudgedTier2> => {
    const entry = resolve(tier2Id);
    if (!entry) throw new ModerationUnavailableError();
    try {
      const { object, model, providerModel, usage } = await callModel(env, deps, {
        entry,
        system: TIER2_SYSTEM_PROMPT,
        user: buildTier2ModerationPayload(input),
        schema: tier2Schema,
        maxOutputTokens: TIER2_MAX_OUTPUT_TOKENS,
        timeoutMs: deps.tier2TimeoutMs ?? TIER2_TIMEOUT_MS,
        maxRetries: 1,
        tier: 2,
        signal,
      });
      if (!tier2Schema.safeParse(object).success) {
        throw new ModerationInvalidOutputError();
      }
      const result = validateTier2Result(object);
      if (!result) throw new ModerationInvalidOutputError();
      return { result, model, providerModel, usage };
    } catch (error) {
      const kind = classifyModerationFailure(error);
      if (kind === "refusal" || kind === "invalid") {
        return refusalTier2(tier2Id ?? entry.id);
      }
      throw error;
    }
  };

  const moderator: DetailedModerator = {
    tier1Detailed,
    tier2Detailed,
    async tier1(input: Tier1Input): Promise<Tier1Result> {
      return (await tier1Detailed(input)).result;
    },
    async tier2(input: Tier2Input): Promise<Tier2Result> {
      return (await tier2Detailed(input)).result;
    },
  };
  return moderator;
}

/**
 * Production moderator from env. Returns null when `MODERATION_MODEL_T1`
 * is unset — T1 is the master switch (review fix F-7): with no tier-1
 * model configured there are no model calls and no AI effects anywhere
 * (tier 2, report intake, and second-read drains all stay off, even if
 * T2 is set). A configured id that is unknown, or whose provider key is
 * missing, still builds a moderator whose calls fail
 * `ModerationUnavailableError` — the wrapper routes that to fail-open
 * (or quarantine under legal suspicion), never to a substitute model.
 */
export function createModeratorFromEnv(
  env: Env,
  deps: ModeratorFactoryDeps = {},
): Moderator | null {
  const t1 = env.MODERATION_MODEL_T1;
  const t2 = env.MODERATION_MODEL_T2;
  if (!t1) return null;
  return buildModerator(env, t1, t2, deps);
}

/**
 * Eval moderator for one candidate id (WP-F): both tiers judge through
 * the same registry entry, fallbacks off (single call, no retries at
 * tier 1). Production code must use `createModeratorFromEnv`.
 */
export function createModeratorForModel(
  env: Env,
  modelId: ModelId,
  deps: ModeratorFactoryDeps = {},
): DetailedModerator {
  return buildModerator(env, modelId, modelId, deps);
}

/**
 * Eval-runner loader name (plan 20 WP-F seam, integrator): the eval
 * script loads `createModeratorForModelId(modelId, env)` and permits
 * eval-only registry ids (openrouter/*) through this entry point only.
 * Production code must use `createModeratorFromEnv`.
 */
export function createModeratorForModelId(
  modelId: ModelId | string,
  env: Env,
  deps: ModeratorFactoryDeps = {},
): DetailedModerator {
  return buildModerator(env, modelId, modelId, {
    ...deps,
    allowEvalOnly: true,
  });
}
