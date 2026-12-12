import { describe, expect, it } from "vitest";
import type { generateText } from "ai";
import { parseEnv, type Env } from "@/lib/env";
import {
  ModerationInvalidOutputError,
  ModerationRefusalError,
  ModerationUnavailableError,
  moderateAtWriteDetailed,
  type Tier1Input,
  type Tier2Input,
} from "./moderate";
import {
  createModeratorForModel,
  createModeratorFromEnv,
  estimateCostUsd,
  resolveModelEntry,
  subprocessorNamesForEnv,
  vendorLabelForModelId,
  type ModeratorFactoryDeps,
} from "./models";

const input: Tier1Input = {
  candidateText: "the ferry was late again",
  previousText: "nobody on the quay minded",
  sameHandAsPrevious: false,
  form: "story",
};

const t2input: Tier2Input = {
  candidateText: "lol",
  thread: [{ hand: 1, text: "the ferry was late" }],
  form: "story",
  priorTier1: null,
  reportSummary: null,
};

const noReport = { reportError: () => {} };

type GenCall = Record<string, unknown>;

function genResult(object: unknown, extra: Record<string, unknown> = {}) {
  return {
    output: object,
    finishReason: "stop",
    usage: {
      inputTokens: 2350,
      outputTokens: 40,
      inputTokenDetails: {
        noCacheTokens: 350,
        cacheReadTokens: 2000,
        cacheWriteTokens: 0,
      },
      outputTokenDetails: { textTokens: 40, reasoningTokens: 0 },
      totalTokens: 2390,
    },
    response: { modelId: "served-model-1" },
    warnings: undefined,
    request: {},
    providerMetadata: undefined,
    ...extra,
  };
}

function stubGenerate(result: unknown) {
  const calls: GenCall[] = [];
  const fn = async (args: GenCall) => {
    calls.push(args);
    if (result instanceof Error) throw result;
    return result;
  };
  return { fn: fn as unknown as typeof generateText, calls };
}

function depsWith(result: unknown): { deps: ModeratorFactoryDeps; calls: GenCall[] } {
  const { fn, calls } = stubGenerate(result);
  return { deps: { generateTextFn: fn }, calls };
}

function anthropicEnv(extra: Record<string, string> = {}): Env {
  return parseEnv({
    MODERATION_MODEL_T1: "anthropic/claude-haiku-5-5",
    MODERATION_MODEL_T2: "anthropic/claude-sonnet-5-5",
    ANTHROPIC_API_KEY: "test-key",
    ...extra,
  });
}

describe("model registry", () => {
  it("resolves every M11 candidate id and refuses unknown ids", () => {
    for (const id of [
      "deepinfra/openai/gpt-oss-20b",
      "deepinfra/openai/gpt-oss-120b",
      "meta/muse-ember-1.1",
      "anthropic/claude-haiku-5-5",
      "anthropic/claude-sonnet-5-5",
      "openai/gpt-6-luna",
      "mistral/mistral-small-2603",
      "groq/openai/gpt-oss-safeguard-20b",
    ]) {
      expect(resolveModelEntry(id as never), id).not.toBeNull();
      expect(resolveModelEntry(id as never)?.price.input).toBeGreaterThan(0);
    }
    expect(resolveModelEntry("acme/unknown-1" as never)).toBeNull();
    expect(resolveModelEntry(undefined)).toBeNull();
    expect(vendorLabelForModelId("deepinfra/openai/gpt-oss-20b" as never)).toBe("DeepInfra");
    expect(vendorLabelForModelId("acme/unknown-1" as never)).toBeNull();
  });

  it("derives subprocessor names from the configured ids only", () => {
    expect(subprocessorNamesForEnv(parseEnv({}))).toEqual([]);
    expect(
      subprocessorNamesForEnv(
        parseEnv({
          MODERATION_MODEL_T1: "deepinfra/openai/gpt-oss-20b",
          MODERATION_MODEL_T2: "anthropic/claude-sonnet-5-5",
        }),
      ),
    ).toEqual(["DeepInfra", "Anthropic"]);
  });

  it("prices stored usage from registry constants", () => {
    const cost = estimateCostUsd(
      { input: 350, output: 40, cacheRead: 2000, cacheCreation: 0 },
      "anthropic/claude-haiku-5-5",
    );
    // $0.10/$0.01/$0.50 per MTok (in/cache-read/out) from vendor research.
    expect(cost).toBeCloseTo(350e-6 * 0.1 + 2000e-6 * 0.01 + 40e-6 * 0.5, 12);
    expect(
      estimateCostUsd({ input: 1, output: 1, cacheRead: 0, cacheCreation: 0 }, "acme/x"),
    ).toBeNull();
  });
});

describe("registry moderator construction", () => {
  it("is null with no model configured (moderation off)", () => {
    expect(createModeratorFromEnv(parseEnv({}))).toBeNull();
  });

  it("F-7: T2 alone does not build a moderator (T1 is the master switch)", () => {
    expect(
      createModeratorFromEnv(
        parseEnv({ MODERATION_MODEL_T2: "groq/openai/gpt-oss-safeguard-20b" }),
      ),
    ).toBeNull();
  });

  it("missing provider key resolves to unavailable, never a substitute", async () => {
    const { deps, calls } = depsWith(genResult({ verdict: "pass", reason: "sincere", confidence: 1 }));
    const env = parseEnv({ MODERATION_MODEL_T1: "deepinfra/openai/gpt-oss-20b" });
    const moderator = createModeratorFromEnv(env, deps);
    expect(moderator).not.toBeNull();
    const outcome = await moderateAtWriteDetailed(moderator!, input, noReport);
    expect(outcome.disposition).toBe("unavailable");
    expect(outcome.failureKind).toBe("unavailable");
    expect(calls).toHaveLength(0);
  });

  it("unknown configured id is unavailable; openrouter ids stay eval-only in production", async () => {
    const { deps, calls } = depsWith(genResult({ verdict: "pass", reason: "sincere", confidence: 1 }));
    const unknown = createModeratorFromEnv(
      parseEnv({ MODERATION_MODEL_T1: "acme/unknown-1", ANTHROPIC_API_KEY: "k" }),
      deps,
    )!;
    await expect(moderateAtWriteDetailed(unknown, input, noReport)).resolves.toMatchObject({
      disposition: "unavailable",
    });

    const openRouter = createModeratorFromEnv(
      parseEnv({
        MODERATION_MODEL_T1: "openrouter/openai/gpt-oss-20b",
        OPENROUTER_API_KEY: "k",
      }),
      deps,
    )!;
    await expect(moderateAtWriteDetailed(openRouter, input, noReport)).resolves.toMatchObject({
      disposition: "unavailable",
    });
    expect(calls).toHaveLength(0);

    const evalModerator = createModeratorForModel(
      parseEnv({ OPENROUTER_API_KEY: "k" }),
      "openrouter/openai/gpt-oss-20b" as never,
      { generateTextFn: deps.generateTextFn, allowEvalOnly: true },
    );
    await expect(evalModerator.tier1(input)).resolves.toMatchObject({ verdict: "pass" });
    expect(calls).toHaveLength(1);
  });
});

describe("tier-1 call shaping (stubbed generateText)", () => {
  it("anthropic: cache breakpoint on the system prefix, effort low, thinking off, 256 tokens, no retries", async () => {
    const { deps, calls } = depsWith(
      genResult({ verdict: "pass", reason: "sincere", confidence: 0.9 }),
    );
    const moderator = createModeratorFromEnv(anthropicEnv(), deps)!;
    await expect(moderator.tier1(input)).resolves.toEqual({
      verdict: "pass",
      reason: "sincere",
      confidence: 0.9,
    });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call["maxOutputTokens"]).toBe(256);
    expect(call["maxRetries"]).toBe(0);
    expect(call["abortSignal"]).toBeInstanceOf(AbortSignal);
    const messages = call["messages"] as Array<Record<string, unknown>>;
    expect(messages).toHaveLength(1);
    expect(messages[0]?.["role"]).toBe("user");
    expect(call["system"]).toMatchObject({
      role: "system",
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
    });
    expect(call["providerOptions"]).toEqual({
      anthropic: { thinking: { type: "disabled" }, effort: "low" },
    });
    expect(call["output"]).toBeDefined();
    // User payload is the framed field set, candidate last.
    const user = messages[0]?.["content"] as string;
    expect(user).toContain("stitch to judge:");
    expect(user).toContain("the ferry was late again");
  });

  it("openai: reasoning effort low at tier 1, no cache marker (automatic caching)", async () => {
    const { deps, calls } = depsWith(
      genResult({ verdict: "pass", reason: "sincere", confidence: 0.9 }),
    );
    const env = parseEnv({
      MODERATION_MODEL_T1: "openai/gpt-6-luna",
      OPENAI_API_KEY: "test-key",
    });
    const moderator = createModeratorFromEnv(env, deps)!;
    await moderator.tier1(input);
    const call = calls[0]!;
    expect(call["providerOptions"]).toEqual({ openai: { reasoningEffort: "low" } });
    expect(String(call["system"] ?? "")).toContain("You classify one stitch");
    const messages = call["messages"] as Array<Record<string, unknown>>;
    expect(messages).toHaveLength(1);
  });

  it("records serving model and cache usage onto the judged outcome", async () => {
    const { deps } = depsWith(genResult({ verdict: "hold", reason: "derail", confidence: 0.7 }));
    const moderator = createModeratorFromEnv(anthropicEnv(), deps)!;
    const outcome = await moderateAtWriteDetailed(moderator, input, noReport);
    // F-1: the stored/priced model is the configured registry id;
    // the provider-reported id rides separately for audit.
    expect(outcome.model).toBe("anthropic/claude-haiku-5-5");
    expect(outcome.providerModel).toBe("served-model-1");
    expect(estimateCostUsd(outcome.usage!, outcome.model!)).not.toBeNull();
    expect(outcome.usage).toEqual({ input: 350, output: 40, cacheRead: 2000, cacheCreation: 0 });
  });

  it("refusal-shaped finish maps to hold at borderline through the wrapper", async () => {
    const { deps } = depsWith(genResult({}, { finishReason: "content-filter" }));
    const moderator = createModeratorFromEnv(anthropicEnv(), deps)!;
    await expect(moderator.tier1(input)).rejects.toBeInstanceOf(ModerationRefusalError);
    const outcome = await moderateAtWriteDetailed(moderator, input, noReport);
    expect(outcome).toMatchObject({
      disposition: "hold",
      failureKind: "refusal",
      attemptReason: "borderline",
    });
  });

  it("schema-invalid output maps to invalid (hold), never pass", async () => {
    const { deps } = depsWith(genResult({ verdict: "pass", reason: "nope", confidence: 0.9 }));
    const moderator = createModeratorFromEnv(anthropicEnv(), deps)!;
    await expect(moderator.tier1(input)).rejects.toBeInstanceOf(ModerationInvalidOutputError);
    const outcome = await moderateAtWriteDetailed(moderator, input, noReport);
    expect(outcome).toMatchObject({ disposition: "hold", failureKind: "invalid" });
  });

  it("fails unavailable without calling when the payload exceeds the envelope", async () => {
    const { deps, calls } = depsWith(genResult({ verdict: "pass", reason: "sincere", confidence: 1 }));
    const moderator = createModeratorFromEnv(anthropicEnv(), deps)!;
    await expect(
      moderator.tier1({ ...input, candidateText: "word ".repeat(20_000) }),
    ).rejects.toBeInstanceOf(ModerationUnavailableError);
    expect(calls).toHaveLength(0);
  });
});

describe("tier-2 call shaping (stubbed generateText)", () => {
  it("uses 2048 output tokens, one retry, medium effort", async () => {
    const { deps, calls } = depsWith(
      genResult({ verdict: "keep", reason: "sincere", confidence: 0.9, note: "fine." }),
    );
    const moderator = createModeratorFromEnv(anthropicEnv(), deps)!;
    await expect(moderator.tier2(t2input)).resolves.toMatchObject({ verdict: "keep" });
    const call = calls[0]!;
    expect(call["maxOutputTokens"]).toBe(2048);
    expect(call["maxRetries"]).toBe(1);
    expect(call["providerOptions"]).toEqual({ anthropic: { effort: "medium" } });
  });

  it("maps a refusal finish to the refusal result (keep-and-flag, never hide)", async () => {
    const { deps } = depsWith(genResult({}, { finishReason: "content-filter" }));
    const moderator = createModeratorFromEnv(anthropicEnv(), deps)!;
    await expect(moderator.tier2(t2input)).resolves.toMatchObject({
      verdict: "refusal",
      reason: "refusal",
    });
  });

  it("passes transport failures through for the worker retry ladder", async () => {
    const transport = new Error("socket hang up");
    transport.name = "APICallError";
    const { deps } = depsWith(transport);
    const moderator = createModeratorFromEnv(anthropicEnv(), deps)!;
    await expect(moderator.tier2(t2input)).rejects.toBe(transport);
  });
});

describe("stubbed HTTP transport (anthropic messages API)", () => {
  it("carries cache_control on the system block and reads cache usage", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const fetchFn: typeof fetch = async (_url, init) => {
      seen.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [
            {
              type: "text",
              text: JSON.stringify({ verdict: "pass", reason: "sincere", confidence: 0.95 }),
            },
          ],
          stop_reason: "end_turn",
          usage: {
            input_tokens: 350,
            output_tokens: 40,
            cache_read_input_tokens: 2000,
            cache_creation_input_tokens: 100,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    const moderator = createModeratorFromEnv(anthropicEnv(), { fetch: fetchFn })!;
    const outcome = await moderateAtWriteDetailed(moderator, input, noReport);
    expect(outcome.disposition).toBe("pass");
    expect(outcome.usage).toEqual({ input: 350, output: 40, cacheRead: 2000, cacheCreation: 100 });
    expect(seen).toHaveLength(1);
    const body = seen[0] ?? {};
    expect(body["model"]).toBe("claude-haiku-5-5");
    expect(body["max_tokens"]).toBe(256);
    const system = body["system"] as Array<Record<string, unknown>>;
    expect(system[0]?.["cache_control"]).toEqual({ type: "ephemeral" });
    expect(String(system[0]?.["text"] ?? "")).toContain("You classify one stitch");
  });
});

describe("stubbed HTTP transport (deepinfra via openai-compatible)", () => {
  it("sends a chat-completions request and reads usage incl. cache tokens", async () => {
    const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchFn: typeof fetch = async (url, init) => {
      seen.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({
          id: "chatcmpl-test",
          object: "chat.completion",
          created: 0,
          model: "openai/gpt-oss-20b",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: JSON.stringify({
                  verdict: "pass",
                  reason: "sincere",
                  confidence: 0.95,
                }),
              },
              finish_reason: "stop",
            },
          ],
          usage: {
            prompt_tokens: 2350,
            completion_tokens: 40,
            total_tokens: 2390,
            prompt_tokens_details: { cached_tokens: 2000 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    const env = parseEnv({
      MODERATION_MODEL_T1: "deepinfra/openai/gpt-oss-20b",
      DEEPINFRA_API_KEY: "test-key",
    });
    const moderator = createModeratorFromEnv(env, { fetch: fetchFn })!;
    const outcome = await moderateAtWriteDetailed(moderator, input, noReport);
    expect(outcome.disposition).toBe("pass");
    expect(outcome.model).toBe("deepinfra/openai/gpt-oss-20b");
    expect(outcome.providerModel).toBe("openai/gpt-oss-20b");
    expect(outcome.usage).toEqual({ input: 350, output: 40, cacheRead: 2000, cacheCreation: 0 });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toContain("api.deepinfra.com");
    const body = seen[0]?.body ?? {};
    expect(body["model"]).toBe("openai/gpt-oss-20b");
    expect(body["max_tokens"] ?? body["max_completion_tokens"]).toBe(256);
  });
});
