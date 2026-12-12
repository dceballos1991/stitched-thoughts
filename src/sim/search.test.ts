import { describe, expect, it } from "vitest";
import type { HandMark, Stitch, Thread } from "@/domain/types";
import { runSearch, suggestTagsFromThreads } from "./search";

let stitchSeq = 0;

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  stitchSeq += 1;
  return {
    threadId: "t",
    hand: `hand-${stitchSeq}`,
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "plain words here",
    createdAt: "2026-06-01T12:00:00Z",
    ...partial,
  };
}

function makeThread(partial: Partial<Thread> & { id: string }): Thread {
  return {
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    createdAt: "2026-06-01T12:00:00Z",
    knottedAt: null,
    stitches: [],
    ...partial,
  };
}

function namedWriterThread(penName: string, handMark: HandMark | null): Thread {
  return makeThread({
    id: `w-${penName}`,
    stitches: [
      makeStitch({
        id: `w-${penName}-s1`,
        threadId: `w-${penName}`,
        hand: `hand-${penName}`,
        signature: "named",
        penName,
        text: "opening words by the named hand",
        ...(handMark !== null ? { handMark } : {}),
      }),
    ],
  });
}

const MARK: HandMark = {
  id: "mark-1",
  width: 200,
  height: 70,
  strokes: [[0, 0, 10, 0, 10, 10]],
  createdAt: "2026-06-01T12:00:00Z",
};

describe("runSearch ranking", () => {
  it("ranks exact above prefix above fuzzy matches", () => {
    const fuzzy = makeThread({
      id: "fuzzy",
      stitches: [makeStitch({ id: "f1", threadId: "fuzzy", text: "the ferri bobbed beside the pier" })],
    });
    const prefix = makeThread({
      id: "prefix",
      stitches: [makeStitch({ id: "p1", threadId: "prefix", text: "a ferryboat waits beyond the pier" })],
    });
    const exact = makeThread({
      id: "exact",
      stitches: [makeStitch({ id: "e1", threadId: "exact", text: "the ferry leaves at dawn" })],
    });
    const results = runSearch([fuzzy, prefix, exact], { q: "ferry" }, []);
    expect(results.threads.map((entry) => entry.thread.id)).toEqual(["exact", "prefix", "fuzzy"]);
    expect(results.threads[0]?.matchedStitchId).toBe("e1");
  });

  it("then ranks by the opaque thread rank, never by hand", () => {
    const low = makeThread({
      id: "low-rank",
      rank: 1,
      stitches: [makeStitch({ id: "l1", threadId: "low-rank", hand: "hand-zzz", text: "the harbour at dawn" })],
    });
    const high = makeThread({
      id: "high-rank",
      rank: 9,
      createdAt: "2026-05-01T12:00:00Z",
      stitches: [makeStitch({ id: "h1", threadId: "high-rank", hand: "hand-aaa", text: "the harbour at dusk" })],
    });
    const results = runSearch([low, high], { q: "harbour" }, []);
    expect(results.threads.map((entry) => entry.thread.id)).toEqual(["high-rank", "low-rank"]);
  });

  it("matches accents folded and highlights in the original text", () => {
    const thread = makeThread({
      id: "cafe",
      stitches: [makeStitch({ id: "c1", threadId: "cafe", text: "un café au lait, s'il vous plaît" })],
    });
    const results = runSearch([thread], { q: "cafe" }, []);
    expect(results.threads).toHaveLength(1);
    const snippet = results.threads[0]?.snippet;
    expect(snippet?.text).toBe("un café au lait, s'il vous plaît");
    const [range] = snippet?.ranges ?? [];
    expect(range).toBeDefined();
    expect(snippet?.text.slice(range?.[0] ?? -1, range?.[1] ?? -1)).toBe("café");
    // And the other way round: an accented query finds unaccented text.
    const plain = makeThread({
      id: "plain",
      stitches: [makeStitch({ id: "p1", threadId: "plain", text: "a cafe by the station" })],
    });
    expect(runSearch([plain], { q: "café" }, []).threads).toHaveLength(1);
  });

  it("finds threads by title and by tag, with no snippet when no stitch matched", () => {
    const byTitle = makeThread({
      id: "by-title",
      title: "Lanterns on the pier",
      stitches: [makeStitch({ id: "t1", threadId: "by-title", text: "nothing relevant here" })],
    });
    const byTag = makeThread({
      id: "by-tag",
      tags: ["lanterns"],
      stitches: [makeStitch({ id: "t2", threadId: "by-tag", text: "nothing relevant here either" })],
    });
    const results = runSearch([byTitle, byTag], { q: "lanterns" }, []);
    expect(results.threads.map((entry) => entry.thread.id).sort()).toEqual(["by-tag", "by-title"]);
    for (const entry of results.threads) {
      expect(entry.snippet).toBeNull();
      expect(entry.matchedStitchId).toBeNull();
    }
    expect(results.tags).toEqual([{ tag: "lanterns", threadCount: 1 }]);
  });
});

describe("runSearch scopes", () => {
  const thread = makeThread({
    id: "t1",
    tags: ["night bus"],
    stitches: [
      makeStitch({
        id: "s1",
        threadId: "t1",
        hand: "h1",
        signature: "named",
        penName: "marrow",
        text: "the night bus climbs the hill",
        ...(MARK ? { handMark: MARK } : {}),
      }),
    ],
  });

  it("returns writers, tags and threads together for a plain query", () => {
    const results = runSearch([thread], { q: "night" }, []);
    expect(results.writers).toEqual([]);
    expect(results.tags).toEqual([{ tag: "night bus", threadCount: 1 }]);
    expect(results.threads.map((entry) => entry.thread.id)).toEqual(["t1"]);
  });

  it("searches tags only for a # query and writers only for an @ query", () => {
    const tagged = runSearch([thread], { q: "#night" }, []);
    expect(tagged.tags).toEqual([{ tag: "night bus", threadCount: 1 }]);
    expect(tagged.writers).toEqual([]);
    expect(tagged.threads).toEqual([]);
    const writers = runSearch([thread], { q: "@marrow" }, []);
    expect(writers.writers).toEqual([{ penName: "marrow", handMark: MARK }]);
    expect(writers.tags).toEqual([]);
    expect(writers.threads).toEqual([]);
  });

  it("honours an explicit scope and the limit", () => {
    const scoped = runSearch([thread], { q: "night", scope: "writers" }, []);
    expect(scoped).toEqual({ writers: [], tags: [], threads: [] });
    expect(runSearch([thread], { q: "night", limit: 0 }, [])).toEqual({
      writers: [],
      tags: [],
      threads: [],
    });
    expect(runSearch([thread], { q: "" }, []).threads).toEqual([]);
  });

  it("prefixes a # query wins over an explicit scope", () => {
    const results = runSearch([thread], { q: "#night", scope: "threads" }, []);
    expect(results.tags).toHaveLength(1);
    expect(results.threads).toEqual([]);
  });
});

describe("runSearch languages", () => {
  const en = makeThread({
    id: "en-1",
    lang: "en",
    stitches: [makeStitch({ id: "e1", threadId: "en-1", text: "the lighthouse keeper climbs the tower" })],
  });
  const es = makeThread({
    id: "es-1",
    lang: "es",
    tags: ["faros"],
    stitches: [makeStitch({ id: "s1", threadId: "es-1", text: "el faro guarda la luz del puerto" })],
  });

  it("shows only threads in the reader languages unless allLanguages is set", () => {
    const enOnly = runSearch([en, es], { q: "faro" }, ["en"]);
    // The English thread does not contain the word; the Spanish one is filtered out.
    expect(enOnly.threads).toEqual([]);
    expect(enOnly.tags).toEqual([]);
    const all = runSearch([en, es], { q: "faro", allLanguages: true }, ["en"]);
    expect(all.threads.map((entry) => entry.thread.id)).toEqual(["es-1"]);
    expect(all.tags).toEqual([{ tag: "faros", threadCount: 1 }]);
    const esReader = runSearch([en, es], { q: "faro" }, ["es"]);
    expect(esReader.threads.map((entry) => entry.thread.id)).toEqual(["es-1"]);
    const noPreference = runSearch([en, es], { q: "faro" }, []);
    expect(noPreference.threads.map((entry) => entry.thread.id)).toEqual(["es-1"]);
  });
});

describe("runSearch anonymity (decision 5)", () => {
  it("never surfaces a writer who has only anonymous stitches", () => {
    // A snapshot thread: the anonymous stitch carries no pen name at all.
    const thread = makeThread({
      id: "anon-thread",
      stitches: [
        makeStitch({
          id: "a1",
          threadId: "anon-thread",
          hand: "hand-x",
          text: "the ghostwriter leaves a lanternfish by the door",
        }),
      ],
    });
    const byWord = runSearch([thread], { q: "ghostwriter" }, []);
    expect(byWord.writers).toEqual([]);
    expect(byWord.threads.map((entry) => entry.thread.id)).toEqual(["anon-thread"]);
    const atQuery = runSearch([thread], { q: "@ghostwriter" }, []);
    expect(atQuery.writers).toEqual([]);
    // Searching the pen name finds no thread either: the word is in the
    // text, so a thread match is words matching — attributed to nobody.
    const byDistinctive = runSearch([thread], { q: "lanternfish" }, []);
    expect(byDistinctive.writers).toEqual([]);
    expect(byDistinctive.threads[0]?.matchedStitchId).toBe("a1");
  });

  it("snippets carry no author fields, whoever signed the stitch", () => {
    const thread = makeThread({
      id: "anon-thread",
      stitches: [
        makeStitch({
          id: "a1",
          threadId: "anon-thread",
          hand: "hand-x",
          text: "the lanternfish glows under the pier",
        }),
      ],
    });
    const results = runSearch([thread], { q: "lanternfish" }, []);
    const snippet = results.threads[0]?.snippet;
    expect(snippet).not.toBeNull();
    expect(Object.keys(snippet ?? {}).sort()).toEqual(["ranges", "text"]);
    expect(JSON.stringify(snippet)).not.toContain("hand-x");
    expect(JSON.stringify(snippet)).not.toContain("penName");
  });

  it("orders anonymous matches without grouping or tracing hands", () => {
    const build = (handA: string, handB: string): Thread[] => [
      makeThread({
        id: "aaa",
        createdAt: "2026-06-01T12:00:00Z",
        stitches: [makeStitch({ id: "a1", threadId: "aaa", hand: handA, text: "the harbour bell rings twice" })],
      }),
      makeThread({
        id: "bbb",
        createdAt: "2026-06-01T12:00:00Z",
        stitches: [makeStitch({ id: "b1", threadId: "bbb", hand: handB, text: "the harbour bell rings once" })],
      }),
    ];
    const first = runSearch(build("hand-one", "hand-two"), { q: "harbour" }, []);
    const swapped = runSearch(build("hand-two", "hand-one"), { q: "harbour" }, []);
    // Same relevance, same rank, same time: the id breaks the tie, and
    // swapping the hands changes nothing — no hand correlation exists.
    expect(first.threads.map((entry) => entry.thread.id)).toEqual(["aaa", "bbb"]);
    expect(swapped.threads.map((entry) => entry.thread.id)).toEqual(
      first.threads.map((entry) => entry.thread.id),
    );
  });

  it("a writer result leads only to named work: anonymous stitches contribute no writer", () => {
    const mixed = makeThread({
      id: "mixed",
      stitches: [
        makeStitch({
          id: "m1",
          threadId: "mixed",
          hand: "h-named",
          signature: "named",
          penName: "marrow",
          text: "named words about the tide",
        }),
        makeStitch({
          id: "m2",
          threadId: "mixed",
          hand: "h-anon",
          text: "anonymous words about the tide",
        }),
      ],
    });
    const results = runSearch([mixed], { q: "@marrow" }, []);
    expect(results.writers).toEqual([{ penName: "marrow", handMark: null }]);
    expect(results.threads).toEqual([]);
  });
});

describe("suggestTagsFromThreads", () => {
  const threads = [
    makeThread({ id: "1", tags: ["night bus", "harbour"] }),
    makeThread({ id: "2", tags: ["night shift", "harbour"] }),
    makeThread({ id: "3", tags: ["night shift"] }),
  ];

  it("puts whole-tag prefix matches first, most-used first among them", () => {
    const suggestions = suggestTagsFromThreads(threads, "nig");
    expect(suggestions[0]).toBe("night shift");
    expect(suggestions).toContain("night bus");
  });

  it("falls back to fuzzy matches, then to most-used tags for an empty prefix", () => {
    expect(suggestTagsFromThreads(threads, "harber")).toContain("harbour");
    expect(suggestTagsFromThreads(threads, "")[0]).toBe("harbour");
    expect(suggestTagsFromThreads(threads, "zzzz")).toEqual([]);
  });
});

describe("runSearch performance", () => {
  it("searches 2,000 threads within budget and finds the needle", () => {
    // Deterministic pseudo-random corpus: ~25-word stitches, varied words.
    let seed = 123456789;
    const rand = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 4294967296;
    };
    const pool = [
      "river", "harbour", "kitchen", "lantern", "garden", "ferry", "letter",
      "winter", "bread", "stair", "window", "morning", "paper", "stone",
      "thunder", "village", "orchard", "ticket", "umbrella", "foxglove",
      "copper", "willow", "harvest", "midnight", "platform", "sundown",
    ];
    const sentence = (): string =>
      Array.from({ length: 25 }, () => pool[Math.floor(rand() * pool.length)] ?? "word").join(" ");
    const threads: Thread[] = [];
    for (let i = 0; i < 2000; i += 1) {
      threads.push(
        makeThread({
          id: `perf-${i}`,
          createdAt: "2026-06-01T12:00:00Z",
          tags: [pool[Math.floor(rand() * pool.length)] ?? "misc"],
          stitches: [0, 1, 2].map((s) =>
            makeStitch({ id: `perf-${i}-s${s}`, threadId: `perf-${i}`, text: sentence() }),
          ),
        }),
      );
    }
    threads.push(
      makeThread({
        id: "needle",
        tags: ["harbourmaster"],
        stitches: [
          makeStitch({ id: "needle-s1", threadId: "needle", text: "the harbourmaster counts the crates at dawn" }),
        ],
      }),
    );
    const started = performance.now();
    const results = runSearch(threads, { q: "harbourmaster" }, []);
    const elapsedMs = performance.now() - started;
    expect(results.threads[0]?.thread.id).toBe("needle");
    expect(elapsedMs).toBeLessThan(1000);
  });
});

describe("namedWriterThread helper sanity", () => {
  it("builds a searchable named writer", () => {
    const results = runSearch([namedWriterThread("marrow", MARK)], { q: "@marrow" }, []);
    expect(results.writers).toEqual([{ penName: "marrow", handMark: MARK }]);
  });
});
