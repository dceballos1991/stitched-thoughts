import { describe, expect, it } from "vitest";
import type { HandMark, Stitch, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { createSimClient, SIM_STORAGE_KEY } from "./client";
import { runSearch, suggestTagsFromThreads } from "./search";

let stitchSeq = 0;

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  stitchSeq += 1;
  return {
    threadId: "t",
    parentStitchId: null,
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
  const base: Thread = {
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-06-01T12:00:00Z",
    knottedAt: null,
    keptByMe: false,
    stitches: [],
    strands: [],
    ...partial,
  };
  const stitches = base.stitches.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: base.stitches[index - 1]?.id ?? null },
  );
  return {
    ...base,
    stitches,
    strands: partial.strands ?? deriveStrands({ stitches, knottedAt: base.knottedAt }),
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
    expect(results.threads.map((entry) => entry.card.id)).toEqual(["exact", "prefix", "fuzzy"]);
    // Anonymous matches carry no byline and no matched-stitch id (F3).
    expect(results.threads[0]?.matchedStitchId).toBeUndefined();
    expect(results.threads[0]).not.toHaveProperty("matchedStitchId");
  });

  it("then ranks by the opaque thread rank, never by hand", () => {
    const low = makeThread({
      id: "low-rank",
      stitches: [makeStitch({ id: "l1", threadId: "low-rank", hand: "hand-zzz", text: "the harbour at dawn" })],
    });
    const high = makeThread({
      id: "high-rank",
      createdAt: "2026-05-01T12:00:00Z",
      stitches: [makeStitch({ id: "h1", threadId: "high-rank", hand: "hand-aaa", text: "the harbour at dusk" })],
    });
    // Rank travels as the client's internal frozen map (privacy F4),
    // bucketed coarsely, and never appears in a result.
    const ranks = new Map([
      ["low-rank", 1],
      ["high-rank", 25],
    ]);
    const results = runSearch([low, high], { q: "harbour" }, [], ranks);
    expect(results.threads.map((entry) => entry.card.id)).toEqual(["high-rank", "low-rank"]);
    expect(results.threads[0]).not.toHaveProperty("rank");
    expect(JSON.stringify(results)).not.toContain("\"rank\"");
  });

  it("buckets close ranks together so one keep cannot flip the order (F4)", () => {
    const older = makeThread({
      id: "older",
      createdAt: "2026-05-01T12:00:00Z",
      stitches: [makeStitch({ id: "o1", threadId: "older", text: "the harbour at dawn" })],
    });
    const newer = makeThread({
      id: "newer",
      createdAt: "2026-06-01T12:00:00Z",
      stitches: [makeStitch({ id: "n1", threadId: "newer", text: "the harbour at dusk" })],
    });
    // A three-point rank gap (one keep, live) sits inside one decile
    // bucket: the tie falls through to newest-first, not to the keep.
    const ranks = new Map([
      ["older", 13],
      ["newer", 10],
    ]);
    const results = runSearch([older, newer], { q: "harbour" }, [], ranks);
    expect(results.threads.map((entry) => entry.card.id)).toEqual(["newer", "older"]);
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
    expect(results.threads.map((entry) => entry.card.id).sort()).toEqual(["by-tag", "by-title"]);
    for (const entry of results.threads) {
      expect(entry.snippet).toBeNull();
      expect(entry.matchedStitchId).toBeUndefined();
    }
    expect(results.tags).toEqual([{ tag: "lanterns" }]);
  });
});

describe("runSearch CJK (flows#2)", () => {
  it("finds a one-character Han query inside a longer clause", () => {
    const thread = makeThread({
      id: "ja-1",
      lang: "ja",
      stitches: [
        makeStitch({ id: "j1", threadId: "ja-1", text: "海は港の外で待ち続けた" }),
      ],
    });
    const results = runSearch([thread], { q: "港" }, []);
    expect(results.threads.map((entry) => entry.card.id)).toEqual(["ja-1"]);
    const snippet = results.threads[0]?.snippet;
    const [range] = snippet?.ranges ?? [];
    expect(snippet?.text.slice(range?.[0] ?? -1, range?.[1] ?? -1)).toBe("港");
  });

  it("finds non-initial Kana and Hangul runs the same way", () => {
    const kana = makeThread({
      id: "ja-2",
      lang: "ja",
      stitches: [
        makeStitch({ id: "j2", threadId: "ja-2", text: "朝の港は息を止めている" }),
      ],
    });
    expect(runSearch([kana], { q: "の港" }, []).threads.map((e) => e.card.id)).toEqual(["ja-2"]);
    const hangul = makeThread({
      id: "ko-1",
      lang: "ko",
      stitches: [
        makeStitch({ id: "k1", threadId: "ko-1", text: "새벽항구는조용했다" }),
      ],
    });
    expect(runSearch([hangul], { q: "항구" }, []).threads.map((e) => e.card.id)).toEqual(["ko-1"]);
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
    expect(results.tags).toEqual([{ tag: "night bus" }]);
    expect(results.threads.map((entry) => entry.card.id)).toEqual(["t1"]);
  });

  it("searches tags and their threads for a # query, writers only for an @ query (flows#4)", () => {
    const tagged = runSearch([thread], { q: "#night" }, []);
    expect(tagged.tags).toEqual([{ tag: "night bus" }]);
    expect(tagged.writers).toEqual([]);
    // The threads carrying the tag come with it, scored by the tag
    // alone (no snippet, no matched stitch) — never other matches.
    expect(tagged.threads.map((entry) => entry.card.id)).toEqual(["t1"]);
    expect(tagged.threads[0]?.snippet).toBeNull();
    expect(tagged.threads[0]?.matchedStitchId).toBeUndefined();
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
    // The prefix scope still applies (tags search: tag rows plus the
    // threads carrying the tag), it is not downgraded to plain threads.
    expect(results.threads.map((entry) => entry.card.id)).toEqual(["t1"]);
    expect(results.threads[0]?.snippet).toBeNull();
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
    expect(all.threads.map((entry) => entry.card.id)).toEqual(["es-1"]);
    expect(all.tags).toEqual([{ tag: "faros" }]);
    const esReader = runSearch([en, es], { q: "faro" }, ["es"]);
    expect(esReader.threads.map((entry) => entry.card.id)).toEqual(["es-1"]);
    const noPreference = runSearch([en, es], { q: "faro" }, []);
    expect(noPreference.threads.map((entry) => entry.card.id)).toEqual(["es-1"]);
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
    expect(byWord.threads.map((entry) => entry.card.id)).toEqual(["anon-thread"]);
    const atQuery = runSearch([thread], { q: "@ghostwriter" }, []);
    expect(atQuery.writers).toEqual([]);
    // Searching the pen name finds no thread either: the word is in the
    // text, so a thread match is words matching — attributed to nobody.
    const byDistinctive = runSearch([thread], { q: "lanternfish" }, []);
    expect(byDistinctive.writers).toEqual([]);
    // The anonymous match names nobody and identifies no stitch (F3).
    expect(byDistinctive.threads[0]?.matchedStitchId).toBeUndefined();
    expect(byDistinctive.threads[0]).not.toHaveProperty("matchedStitchId");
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
    expect(first.threads.map((entry) => entry.card.id)).toEqual(["aaa", "bbb"]);
    expect(swapped.threads.map((entry) => entry.card.id)).toEqual(
      first.threads.map((entry) => entry.card.id),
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

  it("puts whole-tag prefix matches first, alphabetical among ties (no counts, F9/F17)", () => {
    const suggestions = suggestTagsFromThreads(threads, "nig");
    // "night shift" is used twice and "night bus" once, but usage
    // counts never order suggestions: the tie is alphabetical.
    expect(suggestions[0]).toBe("night bus");
    expect(suggestions).toContain("night shift");
  });

  it("falls back to fuzzy matches, then to the visible tags for an empty prefix", () => {
    expect(suggestTagsFromThreads(threads, "harber")).toContain("harbour");
    expect(suggestTagsFromThreads(threads, "")[0]).toBe("harbour");
    expect(suggestTagsFromThreads(threads, "zzzz")).toEqual([]);
  });

  it("scopes suggestions to the reader's languages and blocks (F17)", () => {
    const en = makeThread({ id: "en-t", lang: "en", tags: ["harbour"] });
    const es = makeThread({ id: "es-t", lang: "es", tags: ["faros"] });
    expect(suggestTagsFromThreads([en, es], "far", ["en"])).toEqual([]);
    expect(suggestTagsFromThreads([en, es], "far", ["es"])).toEqual(["faros"]);
    const blockedOpening = makeThread({
      id: "blocked-t",
      lang: "en",
      tags: ["lanterns"],
      stitches: [makeStitch({ id: "b1", threadId: "blocked-t", hand: "hand-blocked" })],
    });
    const reader = {
      readLanguages: [] as string[],
      blockedHands: [{ threadId: "blocked-t", hand: "hand-blocked" }],
    };
    expect(suggestTagsFromThreads([blockedOpening], "lant", reader)).toEqual([]);
    expect(suggestTagsFromThreads([blockedOpening], "lant")).toEqual(["lanterns"]);
  });
});

describe("client.search performance (code#8)", () => {
  it("searches 2,000 threads with a typo query through the real client path within budget", async () => {
    // The shipped path, not runSearch alone: a ≥500-word vocabulary (so
    // the trigram cache cannot memorise the corpus), a fuzzy typo query
    // (the previous corpus word mostly took the reverse-prefix fast
    // path), and client.search over a crafted persisted state — the
    // projection, rank map and highlight-after-slice included.
    let seed = 987654321;
    const rand = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 4294967296;
    };
    const syllables = [
      "ba", "cor", "del", "fir", "gor", "hal", "jan", "kel", "lor", "mir",
      "nas", "per", "qui", "ran", "sol", "tav", "ver", "wal", "yor", "zal",
      "men", "tos", "vik", "sen",
    ];
    const vocabSet = new Set<string>();
    while (vocabSet.size < 600) {
      let word = "";
      for (let k = 0; k < 3; k += 1) {
        word += syllables[Math.floor(rand() * syllables.length)] ?? "ba";
      }
      vocabSet.add(word);
    }
    const vocab = [...vocabSet];
    const pick = (): string => vocab[Math.floor(rand() * vocab.length)] ?? "misc";
    const sentence = (): string =>
      Array.from({ length: 25 }, () => pick()).join(" ");

    globalThis.localStorage?.clear();
    const seedClient = createSimClient();
    seedClient.hydrate();
    const raw = globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "";
    seedClient.dispose();
    const payload = JSON.parse(raw) as { state: { threads: unknown[] } };
    expect(payload.state.threads.length).toBeGreaterThan(0);

    const crafted: unknown[] = [];
    for (let i = 0; i < 2000; i += 1) {
      crafted.push({
        id: `perf-${i}`,
        form: "fragment",
        title: null,
        seed: null,
        tags: [pick()],
        lang: "en",
        createdAt: "2026-06-01T12:00:00Z",
        knottedAt: null,
        keptByMe: false,
        stitches: [0, 1, 2].map((s) => ({
          id: `perf-${i}-s${s}`,
          threadId: `perf-${i}`,
          hand: `hand-${i}-${s}`,
          signature: "anonymous",
          penName: null,
          isMine: false,
          handMarkRef: null,
          ownerPenName: "someone",
          text: sentence(),
          createdAt: "2026-06-01T12:00:00Z",
        })),
      });
    }
    // The needle word stays out of the seed corpus: hydrate seed-merges
    // every seed this crafted state lacks, and a seeded "harbour" would
    // outscore a "harbourmaster" typo query.
    crafted.push({
      id: "needle",
      form: "fragment",
      title: null,
      seed: null,
      tags: ["quokka"],
      lang: "en",
      createdAt: "2026-06-01T12:00:00Z",
      knottedAt: null,
      keptByMe: false,
      stitches: [
        {
          id: "needle-s1",
          threadId: "needle",
          hand: "hand-needle",
          signature: "anonymous",
          penName: null,
          isMine: false,
          handMarkRef: null,
          ownerPenName: "someone",
          text: "the quokka counts the crates at dawn",
          createdAt: "2026-06-01T12:00:00Z",
        },
      ],
    });
    payload.state.threads = crafted;
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const client = createSimClient();
    client.hydrate();
    client.setAutoActivity(false);
    try {
      const started = performance.now();
      const results = await client.search({ q: "quokkw" });
      const elapsedMs = performance.now() - started;
      expect(results.threads[0]?.card.id).toBe("needle");
      expect(elapsedMs).toBeLessThan(1000);
    } finally {
      client.dispose();
      globalThis.localStorage?.clear();
    }
  });
});

describe("namedWriterThread helper sanity", () => {
  it("builds a searchable named writer", () => {
    const results = runSearch([namedWriterThread("marrow", MARK)], { q: "@marrow" }, []);
    expect(results.writers).toEqual([{ penName: "marrow", handMark: MARK }]);
  });
});
