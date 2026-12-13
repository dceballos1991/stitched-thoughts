import { describe, expect, it } from "vitest";
import type { Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { getSearchIndex, runSearch } from "./search";

// Item 12 bench (perf/search): settled-query work at the max SIM
// corpus (400 threads). Generous alarm bound only — the gate that
// matters is the Playwright keystroke-to-paint harness; this guards
// against the per-keystroke rebuild regressing (item 1) and tells
// us whether an inverted index (item 6) is ever justified: if warm
// p95 stays far under the bound at max corpus, it is not.

function corpus(): Thread[] {
  let seed = 424242;
  const rand = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
  };
  const syllables = [
    "ba", "cor", "del", "fir", "gor", "hal", "jan", "kel", "lor", "mir",
    "nas", "per", "qui", "ran", "sol", "tav", "ver", "wal", "yor", "zal",
  ];
  const vocabSet = new Set<string>();
  while (vocabSet.size < 300) {
    let word = "";
    for (let k = 0; k < 3; k += 1) {
      word += syllables[Math.floor(rand() * syllables.length)] ?? "ba";
    }
    vocabSet.add(word);
  }
  const vocab = [...vocabSet];
  const pick = (): string => vocab[Math.floor(rand() * vocab.length)] ?? "misc";
  const sentence = (): string => Array.from({ length: 25 }, () => pick()).join(" ");
  const threads: Thread[] = [];
  for (let i = 0; i < 400; i += 1) {
    const stitches = [0, 1, 2].map((s) => ({
      id: `bench-${i}-s${s}`,
      threadId: `bench-${i}`,
      parentStitchId: s === 0 ? null : `bench-${i}-s${s - 1}`,
      hand: `hand-bench-${i}-${s}`,
      signature: "anonymous" as const,
      penName: null,
      isMine: false,
      text: sentence(),
      createdAt: "2026-06-01T12:00:00Z",
    }));
    threads.push({
      id: `bench-${i}`,
      form: "fragment",
      title: i % 7 === 0 ? sentence() : null,
      seed: null,
      tags: [pick(), pick()],
      lang: "en",
      dailyLineId: null,
      dailyLineHead: null,
      createdAt: "2026-06-01T12:00:00Z",
      knottedAt: null,
      keptByMe: false,
      stitches,
      strands: deriveStrands({ stitches, knottedAt: null }),
    });
  }
  return threads;
}

describe("runSearch bench at max SIM corpus (400 threads)", () => {
  it("warm queries stay far under the item-6 index gate", () => {
    const threads = corpus();
    getSearchIndex(threads); // warm: the index build is once per epoch
    const queries = ["harbour", "#night", "@marrow", "港", "zzzzqq", "the ferry"]
      .flatMap((q) => [{ q }, { q, allLanguages: true }]);
    const samples: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      for (const query of queries) {
        const start = performance.now();
        runSearch(threads, query, []);
        samples.push(performance.now() - start);
      }
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.floor(0.95 * samples.length) - 1] ?? 0;
    const median = samples[Math.floor(samples.length / 2)] ?? 0;
    // Regression alarm, not a gate: item 1 should sit in low single
    // digits here. 100ms leaves CI headroom while still catching a
    // return to per-keystroke re-folding at this corpus size.
    process.stdout.write(
      `search-bench 400 threads: median ${median.toFixed(2)}ms p95 ${p95.toFixed(2)}ms\n`,
    );
    expect(p95).toBeLessThan(100);
    expect(median).toBeLessThan(50);
  });
});
