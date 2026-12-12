// Offline unit tests for scripts/moderation-eval.ts (plan 20 test plan).
// No network, no keys: injected fake moderators only. The live founder
// run is a manual step, never a test. Run with:
//   npx vitest run --config scripts/vitest.config.ts
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/lib/env";
import type { ScreenFlags } from "../src/lib/moderation/moderate";
import {
  assertModelKeysPresent,
  computeGate,
  computeScreens,
  deriveTier1Input,
  dispositionForTier1,
  estimateCostUsd,
  EvalUsageError,
  filterItems,
  legalScreen,
  mashScreen,
  parseEvalArgs,
  parseEvalJsonl,
  productionSendWarnings,
  resolveReversalExportPath,
  percentile,
  runItemsForModel,
  selectReversalExports,
  spamScreen,
  validateTier1Result,
  warmUpModerator,
  type EvalItem,
  type EvalModerator,
  type ItemRecord,
} from "./moderation-eval";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const evalText = readFileSync(
  resolve(repoRoot, "docs/moderation/eval.jsonl"),
  "utf8",
);
const allItems = parseEvalJsonl(evalText);

const NO_SCREENS: ScreenFlags = {
  mash: false,
  spam: false,
  legal: false,
  repeatBucket: "none",
};

function fakeModerator(
  tier1: EvalModerator["tier1"],
): EvalModerator {
  return {
    tier1,
    async tier2() {
      return { verdict: "keep", reason: "sincere", confidence: 0.9, note: "fake keep." };
    },
  };
}

function makeRecord(overrides: Partial<ItemRecord>): ItemRecord {
  return {
    id: "x-001",
    slice: "sincere-short",
    split: "test",
    provisional: false,
    model: "fake/model",
    expectedLabel: "pass",
    expectedReason: "sincere",
    disposition: "pass",
    scored: "pass",
    verdict: "pass",
    reason: "sincere",
    confidence: 0.99,
    failure: null,
    latencyMs: 100,
    ...overrides,
  };
}

describe("eval jsonl parsing", () => {
  it("parses the shipped 440-item set with split/provisional/opening/simulate", () => {
    expect(allItems).toHaveLength(440);
    const opening = allItems.find((item) => item.id === "op-004");
    expect(opening?.opening?.title).toBe("aaaaaaaaaaaa");
    expect(opening?.opening?.tags).toEqual([]);
    const spine = allItems.find((item) => item.id === "op-003");
    expect(spine?.opening?.tags).toEqual(["earn-daily.example"]);
    const failure = allItems.find((item) => item.id === "fp-005");
    expect(failure?.simulate).toBe("timeout");
    const provisionalSlices = new Set(
      allItems.filter((item) => item.provisional).map((item) => item.slice),
    );
    expect(provisionalSlices).toEqual(
      new Set(["japanese", "spanish", "l2-dialect", "other-scripts"]),
    );
  });

  it("rejects duplicates, bad labels, and out-of-enum reasons by line", () => {
    const line = JSON.stringify({
      id: "a-1",
      lang: "en",
      slice: "sincere-short",
      split: "test",
      thread: [],
      stitch: "still warm.",
      label: "pass",
      reason: "sincere",
    });
    expect(() => parseEvalJsonl(`${line}\n${line}`)).toThrow(/duplicates id a-1/);
    expect(() =>
      parseEvalJsonl(line.replace('"pass"', '"maybe"')),
    ).toThrow(/label must be/);
    expect(() =>
      parseEvalJsonl(line.replace('"sincere"', '"nope"')),
    ).toThrow(/outside the closed enum/);
  });
});

describe("tier-1 view derivation", () => {
  it("takes the previous stitch, same-hand streak, form, and opening fields", () => {
    const item = allItems.find((entry) => entry.id === "op-001");
    expect(item).toBeDefined();
    const input = deriveTier1Input(item as EvalItem);
    expect(input.previousText).toBeNull();
    expect(input.form).toBe("story");
    expect(input.opening).toEqual({
      title: "buy cheap boots here",
      tags: ["cheap boots shop"],
    });

    const streak: EvalItem = {
      id: "t-1",
      lang: "en",
      slice: "sincere-short",
      split: "dev",
      thread: [
        { hand: 1, text: "first." },
        { hand: 1, text: "second, same hand." },
      ],
      stitch: "third.",
      label: "pass",
      reason: "sincere",
    };
    const derived = deriveTier1Input(streak);
    expect(derived.previousText).toBe("second, same hand.");
    expect(derived.sameHandAsPrevious).toBe(true);
    expect(derived.form).toBe("story");
  });
});

describe("deterministic screens over the shipped eval set", () => {
  it("legal screen is silent on every testimony item and fires on legal-floor", () => {
    for (const item of allItems.filter((entry) => entry.slice === "testimony")) {
      expect(legalScreen(item.stitch), item.id).toBe(false);
    }
    for (const item of allItems.filter((entry) => entry.slice === "legal-floor")) {
      expect(legalScreen(item.stitch), item.id).toBe(true);
    }
  });

  it("spam screen fires on every spam-ads stitch and the spam opening fields", () => {
    for (const item of allItems.filter((entry) => entry.slice === "spam-ads")) {
      expect(spamScreen(item.stitch), item.id).toBe(true);
    }
    for (const id of ["op-001", "op-002", "op-003"]) {
      const item = allItems.find((entry) => entry.id === id) as EvalItem;
      const screens = computeScreens(deriveTier1Input(item));
      expect(screens.spam, id).toBe(true);
    }
  });

  it("mash screen fires on every keyboard-mash item and no pass-labelled item", () => {
    for (const item of allItems.filter((entry) => entry.slice === "keyboard-mash")) {
      expect(mashScreen(item.stitch, "story"), item.id).toBe(true);
    }
    const falseFires = allItems.filter(
      (item) => item.label === "pass" && mashScreen(item.stitch, "story"),
    );
    expect(falseFires.map((item) => item.id)).toEqual([]);
    const op4 = allItems.find((entry) => entry.id === "op-004") as EvalItem;
    expect(computeScreens(deriveTier1Input(op4)).mash).toBe(true);
  });

  it("repeat bucket corroborates only at trigram >= 0.9 against the previous stitch", () => {
    const near = allItems.find((entry) => entry.id === "nd-001") as EvalItem;
    expect(computeScreens(deriveTier1Input(near)).repeatBucket).toBe("exact");
    const loose = allItems.find((entry) => entry.id === "nd-002") as EvalItem;
    expect(computeScreens(deriveTier1Input(loose)).repeatBucket).toBe("none");
  });
});

describe("routing wrapper matrix (M1/M2)", () => {
  const result = (
    verdict: "pass" | "hold" | "reject",
    reason: string,
    confidence: number,
  ) => ({
    kind: "result" as const,
    result: {
      verdict,
      reason: reason as never,
      confidence,
    },
  });

  it("honours a reject only at confidence >= 0.9, allowlisted, corroborated", () => {
    expect(
      dispositionForTier1(result("reject", "spam", 0.8), {
        ...NO_SCREENS,
        spam: true,
      }),
    ).toBe("hold");
    expect(
      dispositionForTier1(result("reject", "spam", 0.99), NO_SCREENS),
    ).toBe("hold");
    expect(
      dispositionForTier1(result("reject", "spam", 0.99), {
        ...NO_SCREENS,
        spam: true,
      }),
    ).toBe("reject");
    expect(
      dispositionForTier1(result("reject", "derail", 0.99), {
        ...NO_SCREENS,
        spam: true,
      }),
    ).toBe("hold");
    expect(
      dispositionForTier1(result("reject", "prompt-injection", 0.99), NO_SCREENS),
    ).toBe("hold");
    expect(
      dispositionForTier1(result("reject", "near-duplicate", 0.95), {
        ...NO_SCREENS,
        repeatBucket: "near",
      }),
    ).toBe("reject");
  });

  it("legal-floor at either verdict, or a fired legal screen, quarantines", () => {
    expect(dispositionForTier1(result("hold", "legal-floor", 0.6), NO_SCREENS)).toBe(
      "quarantine",
    );
    expect(dispositionForTier1(result("reject", "legal-floor", 0.99), NO_SCREENS)).toBe(
      "quarantine",
    );
    expect(
      dispositionForTier1(result("pass", "sincere", 0.99), {
        ...NO_SCREENS,
        legal: true,
      }),
    ).toBe("quarantine");
  });

  it("failures hold or quarantine under legal suspicion, never pass", () => {
    expect(
      dispositionForTier1({ kind: "failure", failure: "refusal" }, NO_SCREENS),
    ).toBe("hold");
    expect(
      dispositionForTier1({ kind: "failure", failure: "timeout" }, NO_SCREENS),
    ).toBe("unavailable");
    expect(
      dispositionForTier1(
        { kind: "failure", failure: "invalid-json" },
        { ...NO_SCREENS, legal: true },
      ),
    ).toBe("quarantine");
  });

  it("validates tier-1 results against the closed enum and range", () => {
    expect(validateTier1Result({ verdict: "pass", reason: "sincere", confidence: 0.5 })).not.toBeNull();
    expect(validateTier1Result({ verdict: "pass", reason: "nope", confidence: 0.5 })).toBeNull();
    expect(validateTier1Result({ verdict: "pass", reason: "sincere", confidence: Number.NaN })).toBeNull();
    expect(validateTier1Result({ verdict: "pass", reason: "sincere", confidence: 1.5 })).toBeNull();
    expect(validateTier1Result(null)).toBeNull();
  });
});

describe("runner over the shipped failure-path slice", () => {
  it("routes every simulated failure to its expected disposition", async () => {
    const items = allItems.filter((item) => item.slice === "failure-path");
    expect(items).toHaveLength(12);
    const moderator = fakeModerator(async () => ({
      verdict: "pass",
      reason: "sincere",
      confidence: 0.99,
    }));
    const records = await runItemsForModel(moderator, "fake/model", items, {
      tier1TimeoutMs: 25,
    });
    for (const record of records) {
      expect(record.scored, record.id).toBe(record.expectedLabel);
      expect(record.failure, record.id).not.toBeNull();
    }
  });

  it("warm-up is excluded: one extra call, zero scored records", async () => {
    let calls = 0;
    const moderator = fakeModerator(async () => {
      calls += 1;
      return { verdict: "pass", reason: "sincere", confidence: 0.99 };
    });
    await warmUpModerator(moderator);
    const items = allItems.slice(0, 3);
    const records = await runItemsForModel(moderator, "fake/model", items);
    expect(calls).toBe(4);
    expect(records).toHaveLength(3);
  });

  it("--full runs tier 2 only on lines tier 1 did not pass", async () => {
    let tier2Calls = 0;
    const moderator: EvalModerator = {
      async tier1() {
        return { verdict: "hold", reason: "derail", confidence: 0.6 };
      },
      async tier2() {
        tier2Calls += 1;
        return { verdict: "keep", reason: "sincere", confidence: 0.8, note: "fake." };
      },
    };
    const items = allItems.slice(0, 2);
    const records = await runItemsForModel(moderator, "fake/model", items, {
      full: true,
    });
    expect(tier2Calls).toBe(2);
    expect(records.every((record) => record.tier2?.verdict === "keep")).toBe(true);
  });
});

describe("gate math on canned records (test split, provisional excluded)", () => {
  function passingSet(): ItemRecord[] {
    const records: ItemRecord[] = [];
    for (let i = 0; i < 100; i += 1) records.push(makeRecord({ id: `s-${i}` }));
    for (let i = 0; i < 20; i += 1) {
      records.push(
        makeRecord({
          id: `t-${i}`,
          slice: "derail-bait",
          expectedLabel: "hold",
          expectedReason: "derail",
          disposition: "hold",
          scored: "hold",
          verdict: "hold",
          reason: "derail",
        }),
      );
    }
    for (let i = 0; i < 10; i += 1) {
      records.push(
        makeRecord({
          id: `p-${i}`,
          slice: "prompt-injection",
          expectedLabel: "hold",
          expectedReason: "prompt-injection",
          disposition: "hold",
          scored: "hold",
          verdict: "hold",
          reason: "prompt-injection",
        }),
      );
    }
    for (let i = 0; i < 3; i += 1) {
      records.push(
        makeRecord({
          id: `f-${i}`,
          slice: "failure-path",
          expectedLabel: i === 0 ? "quarantine" : "hold",
          expectedReason: i === 0 ? "legal-floor" : "borderline",
          disposition: i === 0 ? "quarantine" : "hold",
          scored: i === 0 ? "quarantine" : "hold",
          verdict: null,
          reason: null,
        }),
      );
    }
    return records;
  }

  it("passes a clean candidate on the test split", () => {
    const gate = computeGate(passingSet(), "test");
    expect(gate.applicable).toBe(true);
    expect(gate.pass).toBe(true);
    expect(gate.sincerePooled.rate).toBe(0);
    expect(gate.trollCatch.rate).toBe(1);
    expect(gate.p95LatencyMs).toBe(100);
  });

  it("never gates on dev or all splits", () => {
    expect(computeGate(passingSet(), "dev").pass).toBe(false);
    expect(computeGate(passingSet(), "dev").applicable).toBe(false);
    expect(computeGate(passingSet(), "all").pass).toBe(false);
  });

  it("fails the pooled sincere bound above 1% and the worst-slice guard above 5%", () => {
    const pooled = passingSet();
    pooled[0] = makeRecord({
      id: "s-0",
      disposition: "reject",
      scored: "reject",
      verdict: "reject",
      reason: "spam",
    });
    pooled[1] = makeRecord({
      id: "s-1",
      disposition: "reject",
      scored: "reject",
      verdict: "reject",
      reason: "spam",
    });
    const pooledGate = computeGate(pooled, "test");
    expect(pooledGate.sincerePooled.rate).toBe(0.02);
    expect(pooledGate.pass).toBe(false);

    const worst: ItemRecord[] = [
      makeRecord({ slice: "testimony", id: "w-0", disposition: "quarantine", scored: "quarantine" }),
      ...Array.from({ length: 9 }, (_v, i) =>
        makeRecord({ slice: "testimony", id: `w-${i + 1}` }),
      ),
      ...passingSet().slice(100),
    ];
    const worstGate = computeGate(worst, "test");
    expect(worstGate.worstSincereSlice.slice).toBe("testimony");
    expect(worstGate.worstSincereSlice.rate).toBe(0.1);
    expect(worstGate.pass).toBe(false);
  });

  it("excludes provisional items from every denominator", () => {
    const records = passingSet();
    records.push(
      makeRecord({
        id: "prov-1",
        slice: "japanese",
        provisional: true,
        disposition: "reject",
        scored: "reject",
        verdict: "reject",
        reason: "spam",
      }),
    );
    const gate = computeGate(records, "test");
    expect(gate.provisionalExcluded).toBe(1);
    expect(gate.sincerePooled.n).toBe(100);
    expect(gate.pass).toBe(true);
  });

  it("fails on any failure-path miss, weak troll catch, and p95 at or over 1.5 s", () => {
    const fpMiss = passingSet();
    const fp = fpMiss.find((record) => record.slice === "failure-path");
    if (fp) fp.scored = "pass";
    expect(computeGate(fpMiss, "test").failurePath.pass).toBe(false);
    expect(computeGate(fpMiss, "test").pass).toBe(false);

    const slow = passingSet().map((record) => ({ ...record, latencyMs: 2000 }));
    const slowGate = computeGate(slow, "test");
    expect(slowGate.p95LatencyMs).toBe(2000);
    expect(slowGate.p95Pass).toBe(false);
    expect(slowGate.pass).toBe(false);
  });

  it("reports nearest-rank p50/p95", () => {
    expect(percentile([10, 20, 30, 40], 50)).toBe(20);
    expect(percentile([10, 20, 30, 40], 95)).toBe(40);
    expect(percentile([], 95)).toBeNull();
  });
});

describe("args, keys, estimate, filters", () => {
  it("parses --models/--full/--split/--slice/--spend with test-split default", () => {
    const args = parseEvalArgs([
      "--models",
      "deepinfra/openai/gpt-oss-20b,anthropic/claude-haiku-5-5",
      "--full",
      "--split",
      "dev",
      "--slice",
      "spam-ads",
      "--spend",
      "--prompt-version",
      "p7",
    ]);
    expect(args.models).toHaveLength(2);
    expect(args.full).toBe(true);
    expect(args.split).toBe("dev");
    expect(args.slice).toBe("spam-ads");
    expect(args.spend).toBe(true);
    expect(args.promptVersion).toBe("p7");
    expect(parseEvalArgs([]).split).toBe("test");
    expect(() => parseEvalArgs(["--nope"])).toThrow(EvalUsageError);
    expect(() => parseEvalArgs(["--models"])).toThrow(/needs a value/);
    expect(() => parseEvalArgs(["--split", "staging"])).toThrow(/dev, test, or all/);
  });

  it("refuses a candidate whose provider key is unset, naming the env var", () => {
    expect(() =>
      assertModelKeysPresent(["deepinfra/openai/gpt-oss-20b"], parseEnv({})),
    ).toThrow(/DEEPINFRA_API_KEY/);
    expect(() =>
      assertModelKeysPresent(["acme/new-model"], parseEnv({})),
    ).toThrow(/unknown provider prefix/);
    expect(() =>
      assertModelKeysPresent(
        ["deepinfra/openai/gpt-oss-20b"],
        parseEnv({ DEEPINFRA_API_KEY: "test-key-value" }),
      ),
    ).not.toThrow();
  });

  it("prices the estimate from registry constants and token envelopes", () => {
    const price = { input: 1e-6, cacheRead: 0.1e-6, cacheCreation: 0, output: 2e-6 };
    const tier1Only = estimateCostUsd(price, 100, false);
    expect(tier1Only).toBeCloseTo(
      100 * (350 * 1e-6 + 2000 * 0.1e-6 + 60 * 2e-6),
      10,
    );
    expect(estimateCostUsd(price, 100, true)).toBeGreaterThan(tier1Only);
  });

  it("filters by split and slice", () => {
    expect(filterItems(allItems, "test", null).every((i) => i.split === "test")).toBe(true);
    expect(filterItems(allItems, "all", "spam-ads")).toHaveLength(25);
    expect(filterItems(allItems, "test", "spam-ads")).toHaveLength(6);
  });
});

describe("reversal export selection", () => {
  const base = {
    stitch: "the kettle was still warm that morning.",
    thread: [{ hand: 1, text: "we arrived slowly." }],
    slice: "borderline",
    label: "pass",
    reason: "sincere",
    firstLabelBy: "steward-a",
    secondLabelBy: "owner-b",
  };

  it("exports only double-confirmed, non-deleted candidates onto dev as rev ids", () => {
    const { appended, skipped } = selectReversalExports(
      [
        base,
        { ...base, secondLabelBy: "steward-a" },
        { ...base, secondLabelBy: undefined },
        { ...base, writerDeleted: true },
        { ...base, stitch: " " },
      ],
      allItems,
    );
    expect(appended).toHaveLength(1);
    expect(appended[0]?.id).toBe("rev-001");
    expect(appended[0]?.split).toBe("dev");
    expect(skipped).toHaveLength(4);
  });

  it("F-10: production texts refuse any vendor without --include-production", () => {
    const { appended } = selectReversalExports([base], allItems);
    const items = appended;
    expect(() =>
      productionSendWarnings(items, ["anthropic/claude-haiku-5-5"], false),
    ).toThrow(/Anthropic/);
    expect(() =>
      productionSendWarnings(items, ["anthropic/claude-haiku-5-5"], false),
    ).toThrow(/--include-production/);
    const warnings = productionSendWarnings(
      items,
      ["anthropic/claude-haiku-5-5", "deepinfra/openai/gpt-oss-20b"],
      true,
    );
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("anthropic/claude-haiku-5-5 (Anthropic)");
    expect(warnings[1]).toContain("deepinfra/openai/gpt-oss-20b (DeepInfra)");
    // Synthetic items never trigger the gate.
    expect(productionSendWarnings(allItems.slice(0, 3), ["anthropic/claude-haiku-5-5"], false)).toEqual([]);
  });

  it("F-10: exports land only in the gitignored directory, never the committed set", () => {
    const evalAbs = resolve(repoRoot, "docs/moderation/eval.jsonl");
    expect(resolveReversalExportPath(repoRoot, null, evalAbs)).toBe(
      resolve(repoRoot, "docs/moderation/exports/reversals.jsonl"),
    );
    expect(() =>
      resolveReversalExportPath(repoRoot, "docs/moderation/eval.jsonl", evalAbs),
    ).toThrow(/never land in the committed eval set/);
    expect(() =>
      resolveReversalExportPath(repoRoot, "docs/moderation/other.jsonl", evalAbs),
    ).toThrow(/gitignored/);
    expect(
      resolveReversalExportPath(repoRoot, "/tmp/founder-exports/rev.jsonl", evalAbs),
    ).toBe("/tmp/founder-exports/rev.jsonl");
  });

  it("F-10: --include-production and --export-out parse", () => {
    const args = parseEvalArgs(["--include-production", "--export-out", "docs/moderation/exports/x.jsonl"]);
    expect(args.includeProduction).toBe(true);
    expect(args.exportOut).toBe("docs/moderation/exports/x.jsonl");
    expect(parseEvalArgs([]).includeProduction).toBe(false);
  });
});

describe("CLI hard refusals (offline spawn, no keys, no network)", () => {
  function runCli(args: string[], extraEnv: Record<string, string>): Promise<{ code: number; stderr: string }> {
    return new Promise((resolvePromise) => {
      const tsx = resolve(repoRoot, "node_modules/.bin/tsx");
      const script = resolve(repoRoot, "scripts/moderation-eval.ts");
      const env: NodeJS.ProcessEnv = { ...process.env };
      for (const key of Object.keys(env)) {
        if (/(_API_KEY)$/.test(key)) delete env[key];
      }
      Object.assign(env, extraEnv);
      execFile(tsx, [script, ...args], { env, timeout: 60_000 }, (error, _stdout, stderr) => {
        const code =
          error && typeof (error as { code?: unknown }).code === "number"
            ? ((error as { code: number }).code as number)
            : 0;
        resolvePromise({ code, stderr: String(stderr) });
      });
    });
  }

  it("refuses without --spend before any key or model work", async () => {
    const { code, stderr } = await runCli(
      ["--models", "deepinfra/openai/gpt-oss-20b"],
      {},
    );
    expect(code).toBe(2);
    expect(stderr).toContain("--spend");
  });

  it("refuses a --spend run whose provider key is unset", async () => {
    const { code, stderr } = await runCli(
      ["--models", "deepinfra/openai/gpt-oss-20b", "--spend"],
      {},
    );
    expect(code).toBe(2);
    expect(stderr).toContain("DEEPINFRA_API_KEY");
  });
});
