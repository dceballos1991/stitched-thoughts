// Privacy regression tests (round 3 audit, docs/PRIVACY.md): each
// finding's scratch probe turned into a real test against the fixed
// contract. F16 (bell) and F10 (URL/dialog) live in their UI suites;
// F1/F2/F6/F13/F14/F18/F19/F21/F22 are backend requirements documented
// in docs/PRIVACY.md, with the cheap prototype halves tested here or
// beside their surfaces.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Stitch, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { createSimClient, SIM_STORAGE_KEY, type SimClient } from "./client";
import { runSearch } from "./search";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0));
  globalThis.localStorage?.clear();
});

afterEach(() => {
  vi.useRealTimers();
  globalThis.localStorage?.clear();
});

function makeClient(): SimClient {
  const client = createSimClient();
  client.hydrate();
  client.setAutoActivity(false);
  return client;
}

const words = (count: number): string =>
  Array.from({ length: count }, (_, index) => `word${index + 1}`).join(" ");

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "t",
    parentStitchId: null,
    hand: "hand-x",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "plain words here",
    createdAt: "2026-06-01T12:00:00.123Z",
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
    createdAt: "2026-06-01T12:00:00.123Z",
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

let mutationSeq = 0;
const nextMutationId = (): string => `mutation-${(mutationSeq += 1)}`;

describe("F3: search results carry only what the row renders", () => {
  it("returns a v2 projection for an anonymous match: card + snippet, no matched id, hands, rank or pen name", () => {
    const stitchWords = [
      ...Array.from({ length: 24 }, (_, i) => `filler${i}`),
      "quixotic",
      ...Array.from({ length: 25 }, (_, i) => `tail${i}`),
    ].join(" ");
    const thread = makeThread({
      id: "anon-thread",
      stitches: [
        makeStitch({
          id: "anon-stitch-1",
          threadId: "anon-thread",
          hand: "hand-secret-1",
          text: stitchWords,
          createdAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
    });
    const results = runSearch([thread], { q: "quixotic" }, []);
    expect(results.threads).toHaveLength(1);
    const row = results.threads[0];
    expect(row?.card.id).toBe("anon-thread");
    expect(row?.matchedStitchId).toBeUndefined();
    // Anonymous match: the matched stitch id key is omitted entirely.
    expect(Object.keys(row ?? {}).sort()).toEqual(["card", "snippet"]);
    // Windowed around the match, never the whole 50-word stitch.
    const snippetWords = (row?.snippet?.text ?? "").split(/\s+/u).filter(Boolean);
    expect(snippetWords.length).toBeLessThan(50);
    expect(snippetWords).toContain("quixotic");
    const [range] = row?.snippet?.ranges ?? [];
    expect(row?.snippet?.text.slice(range?.[0] ?? -1, range?.[1] ?? -1)).toBe("quixotic");
    // Nothing to correlate with: no hand id, rank or pen name; the
    // slice stitch is anonymous and the card time is minute-truncated.
    const json = JSON.stringify(row);
    expect(json).not.toContain("hand-secret-1");
    expect(json).not.toContain("\"rank\"");
    expect(row?.card.visibleStitches[0]?.penName).toBeNull();
    expect(row?.card.lastStitchAt).toBe("2026-06-01T12:00:00.000Z");
  });

  it("names a byline only when the matched stitch itself was signed named", () => {
    const thread = makeThread({
      id: "named-thread",
      stitches: [
        makeStitch({
          id: "n1",
          threadId: "named-thread",
          hand: "hand-named",
          signature: "named",
          penName: "moth",
          text: "the lanternfish glows under the pier",
        }),
        makeStitch({
          id: "n2",
          threadId: "named-thread",
          hand: "hand-anon",
          text: "another lanternfish drifts past quietly",
        }),
      ],
    });
    const byNamed = runSearch([thread], { q: "lanternfish" }, []);
    // Either stitch may win the tie; a byline appears only for a named
    // winner — never from the other stitch in the thread.
    const row = byNamed.threads[0];
    expect(
      row?.matchedStitchId === undefined ||
        row?.card.visibleStitches.find((stitch) => stitch.id === row?.matchedStitchId)
          ?.penName === "moth",
    ).toBe(true);
    const onlyNamed = makeThread({
      id: "only-named",
      stitches: [
        makeStitch({
          id: "o1",
          threadId: "only-named",
          signature: "named",
          penName: "moth",
          text: "the lanternfish glows under the pier",
        }),
      ],
    });
    const onlyNamedRow = runSearch([onlyNamed], { q: "lanternfish" }, []).threads[0];
    expect(onlyNamedRow?.matchedStitchId).toBe("o1");
    expect(
      onlyNamedRow?.card.visibleStitches.find((stitch) => stitch.id === "o1")?.penName,
    ).toBe("moth");
  });

  it("headings are the title or the first opening words", () => {
    const titled = makeThread({
      id: "titled",
      title: "Harbour lights",
      stitches: [makeStitch({ id: "t1", threadId: "titled", text: "unrelated opening words here" })],
    });
    expect(runSearch([titled], { q: "harbour" }, []).threads[0]?.card.title).toBe("Harbour lights");
    const untitled = makeThread({
      id: "untitled",
      stitches: [
        makeStitch({
          id: "u1",
          threadId: "untitled",
          text: "one two three four five six seven eight nine ten",
        }),
      ],
    });
    const row = runSearch([untitled], { q: "three" }, []).threads[0];
    expect(row?.card.openingSnippet).toBe("one two three four five six...");
    expect(row?.card.form).toBe("fragment");
    expect(row?.card.lang).toBe("en");
    expect(row?.card.tags).toEqual([]);
  });

  it("client.search returns the same v2 shape, with minute-truncated card times", async () => {
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "a quokka glows under the pier at midnight tonight",
      signature: "anonymous",
      useSeed: false,
      tags: ["pier"],
    });
    const results = await client.search({ q: "quokka" });
    expect(results.threads).toHaveLength(1);
    const row = results.threads[0];
    expect(row?.card.id).toBe(thread.id);
    expect(row?.matchedStitchId).toBeUndefined();
    expect(row?.card.lastStitchAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/);
    const json = JSON.stringify(results);
    expect(json).not.toContain(thread.stitches[0]?.hand ?? "no-hand");
    expect(json).not.toContain("\"rank\"");
    expect(json).not.toContain("matchedStitchId");
  });
});

describe("F8: search honours the reader's blocks", () => {
  const blockedThread = makeThread({
    id: "blocked-opening",
    stitches: [
      makeStitch({
        id: "b1",
        threadId: "blocked-opening",
        hand: "hand-blocked",
        signature: "named",
        penName: "blockedwriter",
        text: "blockedunique words open this thread",
      }),
      makeStitch({
        id: "b2",
        threadId: "blocked-opening",
        hand: "hand-visible",
        text: "visible words follow after that",
      }),
    ],
  });
  const mixedThread = makeThread({
    id: "mixed",
    stitches: [
      makeStitch({
        id: "m1",
        threadId: "mixed",
        hand: "hand-opener",
        signature: "named",
        penName: "visiblewriter",
        text: "ordinary opening words here today",
      }),
      makeStitch({
        id: "m2",
        threadId: "mixed",
        hand: "hand-second-blocked",
        signature: "named",
        penName: "blockedwriter",
        text: "sharedword from the blocked hand",
      }),
      makeStitch({
        id: "m3",
        threadId: "mixed",
        hand: "hand-third",
        text: "sharedword from a visible hand",
      }),
    ],
  });
  const reader = {
    readLanguages: [] as string[],
    blockedHands: [
      { threadId: "blocked-opening", hand: "hand-blocked" },
      { threadId: "mixed", hand: "hand-second-blocked" },
    ],
  };

  it("never surfaces a thread whose opening hand is blocked", () => {
    const results = runSearch([blockedThread, mixedThread], { q: "blockedunique" }, reader);
    expect(results.threads).toEqual([]);
    expect(JSON.stringify(results)).not.toContain("blockedunique");
  });

  it("a blocked stitch never scores, quotes or names a byline", () => {
    const results = runSearch([mixedThread], { q: "sharedword" }, reader);
    expect(results.threads).toHaveLength(1);
    const row = results.threads[0];
    expect(row?.snippet?.text).toContain("visible hand");
    expect(row?.snippet?.text).not.toContain("blocked hand");
    expect(row?.matchedStitchId).toBeUndefined();
    expect(JSON.stringify(results)).not.toContain("blockedwriter");
  });

  it("blocked named work collects no writer row", () => {
    const results = runSearch([blockedThread, mixedThread], { q: "@blockedwriter" }, reader);
    expect(results.writers).toEqual([]);
    const unblocked = runSearch([blockedThread], { q: "@blockedwriter" }, []);
    expect(unblocked.writers.map((writer) => writer.penName)).toEqual(["blockedwriter"]);
  });

  it("the client applies the signed-in reader's blocks from the session", async () => {
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    const snapshot = client.getSnapshot();
    const target = snapshot.threads.find(
      (thread) => thread.knottedAt === null && (thread.stitches[1]?.text.includes(" ") ?? false),
    );
    expect(target).toBeDefined();
    if (target === undefined) return;
    const blockedStitch = target.stitches.find((stitch) => !stitch.isMine);
    expect(blockedStitch).toBeDefined();
    if (blockedStitch === undefined) return;
    const distinctive = (blockedStitch.text.match(/[\p{L}]{6,}/gu) ?? []).find(
      (word) => word.length >= 6,
    );
    expect(distinctive).toBeDefined();
    await client.block({ threadId: target.id, hand: blockedStitch.hand });
    const results = await client.search({ q: distinctive ?? "" });
    for (const row of results.threads) {
      if (row.card.id === target.id) {
        expect(row.snippet?.text).not.toContain(blockedStitch.text);
      }
    }
  });
});

describe("F9: no tag counts anywhere in the contract", () => {
  it("tag rows carry only the tag, ordered alphabetically on ties — not by usage", () => {
    const threads = [
      makeThread({ id: "1", tags: ["night zebra"] }),
      makeThread({ id: "2", tags: ["night zebra"] }),
      makeThread({ id: "3", tags: ["night zebra"] }),
      makeThread({ id: "4", tags: ["night apple"] }),
    ];
    const results = runSearch(threads, { q: "night" }, []);
    expect(results.tags).toEqual([{ tag: "night apple" }, { tag: "night zebra" }]);
    expect(JSON.stringify(results.tags)).not.toContain("threadCount");
    expect(JSON.stringify(results.tags)).not.toContain("count");
  });

  it("the language filter reveals no per-language tag composition", () => {
    const threads = [
      makeThread({ id: "en", lang: "en", tags: ["harbour"] }),
      makeThread({ id: "es", lang: "es", tags: ["harbour"] }),
    ];
    const enOnly = runSearch(threads, { q: "harbour" }, ["en"]);
    const all = runSearch(threads, { q: "harbour", allLanguages: true }, ["en"]);
    expect(enOnly.tags).toEqual(all.tags);
    expect(JSON.stringify(enOnly)).not.toContain("threadCount");
  });
});

describe("F4: rank never leaves the boundary and ordering is frozen daily", () => {
  it("snapshots and search payloads carry no rank field at all", async () => {
    const client = makeClient();
    const snapshot = client.getSnapshot();
    for (const thread of snapshot.threads) {
      expect("rank" in thread).toBe(false);
    }
    expect(JSON.stringify(snapshot)).not.toContain("\"rank\"");
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "harbourwatch alpha words here now",
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const results = await client.search({ q: "harbourwatch" });
    expect(JSON.stringify(results)).not.toContain("\"rank\"");
  });

  it("a same-day keep cannot move search order (frozen at the boundary)", async () => {
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    const first = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "harbourwatch alpha words here now",
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const second = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "harbourwatch beta words here now",
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const before = (await client.search({ q: "harbourwatch" })).threads.map(
      (row) => row.card.id,
    );
    expect(before).toEqual(expect.arrayContaining([first.id, second.id]));
    // A keep moved this thread's live rank by exactly 3 under the old
    // code; the frozen, bucketed ordering must not flip.
    await client.toggleKeep(first.id);
    await client.toggleKeep(first.id);
    const after = (await client.search({ q: "harbourwatch" })).threads.map(
      (row) => row.card.id,
    );
    expect(after).toEqual(before);
  });
});

describe("F5: the daily snapshot freezes at the UTC boundary instant", () => {
  it("the first publish after midnight is not counted in that day's snapshot", async () => {
    vi.setSystemTime(new Date(Date.UTC(2026, 5, 10, 23, 30, 0)));
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "boundary alpha words before midnight",
      signature: "named",
      useSeed: false,
      tags: [],
    });
    // Nothing has committed yet on the new UTC day; this publish is the
    // first commit after the boundary — the old mechanism counted it
    // in the snapshot labelled as of this day.
    vi.setSystemTime(new Date(Date.UTC(2026, 5, 11, 0, 1, 0)));
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "boundary beta words after midnight",
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const stats = await client.getPublicStats("tester_one");
    expect(stats?.asOf).toBe("2026-06-11");
    expect(stats?.threadsStitched).toBe(1);
    // The live profile still shows both threads; only the frozen
    // public numbers exclude the after-boundary one.
    expect(
      client.getSnapshot().threads.filter((thread) =>
        thread.stitches.some((stitch) => stitch.isMine && stitch.signature === "named"),
      ),
    ).toHaveLength(2);
  });
});

describe("F7: public stats are fetched per profile, never in bulk", () => {
  it("snapshots carry no bulk map; one writer's numbers come from getPublicStats", async () => {
    const client = makeClient();
    const snapshot = client.getSnapshot();
    expect("publicStatsSnapshot" in snapshot).toBe(false);
    expect(JSON.stringify(snapshot)).not.toContain("threadsStitched");
    const marrow = await client.getPublicStats("marrow");
    expect(marrow?.threadsStitched).toBeGreaterThan(0);
    expect(marrow?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await client.getPublicStats("definitely_nobody")).toBeNull();
  });
});

describe("F11: drafts are keyed per identity", () => {
  it("one writer's draft is never offered to the next identity, and returns for its owner", async () => {
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    const threadId = client.getSnapshot().threads[0]?.id ?? "";
    expect(threadId).not.toBe("");
    await client.saveDraft({
      kind: "stitch",
      threadId,
      text: "secret unpublished draft words",
      signature: "anonymous",
      updatedAt: "",
    });
    expect(client.getSnapshot().drafts).toHaveLength(1);
    await client.signOut();
    // Signed out, the draft rests in its owner's bucket — not offered.
    expect(client.getSnapshot().drafts ?? []).toEqual([]);
    await client.signIn({ penName: "second_writer" });
    expect(client.getSnapshot().drafts ?? []).toEqual([]);
    expect(JSON.stringify(client.getSnapshot())).not.toContain("secret unpublished draft");
    await client.signOut();
    await client.signIn({ penName: "tester_one" });
    const restored = client.getSnapshot().drafts ?? [];
    expect(restored).toHaveLength(1);
    expect(restored[0]?.kind === "stitch" ? restored[0].text : "").toBe(
      "secret unpublished draft words",
    );
  });
});

describe("F12: invite notices never name an anonymous-only inviter", () => {
  function craftedThread(signature: "named" | "anonymous"): Record<string, unknown> {
    return {
      id: "crafted-thread",
      form: "fragment",
      title: null,
      seed: null,
      tags: [],
      lang: "en",
      createdAt: "2026-06-10T12:00:00.000Z",
      knottedAt: null,
      keptByMe: false,
      stitches: [
        {
          id: "crafted-stitch",
          threadId: "crafted-thread",
          hand: "crafted-hand",
          signature,
          penName: signature === "named" ? "marrow" : null,
          isMine: false,
          handMarkRef: null,
          ownerPenName: "marrow",
          text: "crafted participant words for invites",
          createdAt: "2026-06-10T12:00:00.000Z",
        },
      ],
    };
  }

  async function clientWithCraftedThread(signature: "named" | "anonymous"): Promise<SimClient> {
    const first = makeClient();
    await first.signIn({ penName: "tester_one" });
    first.dispose();
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as { state: { threads: unknown[] } };
    payload.state.threads = [craftedThread(signature)];
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));
    return makeClient();
  }

  it("an inviter whose only stitch here is anonymous stays unnamed: someone invited you", async () => {
    const client = await clientWithCraftedThread("anonymous");
    // Seed-merge restores the seed threads this crafted state lacks, so
    // pin the random thread pick to the first eligible thread (crafted).
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    expect(client.inviteMeNow()).toBe(true);
    random.mockRestore();
    const invited = client
      .getSnapshot()
      .notifications.filter((entry) => entry.kind === "invited");
    expect(invited).toHaveLength(1);
    expect(invited[0]?.penName).toBeNull();
  });

  it("a participant with a named stitch in the thread is named", async () => {
    const client = await clientWithCraftedThread("named");
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    expect(client.inviteMeNow()).toBe(true);
    random.mockRestore();
    const invited = client
      .getSnapshot()
      .notifications.filter((entry) => entry.kind === "invited");
    expect(invited).toHaveLength(1);
    expect(invited[0]?.penName).toBe("marrow");
  });
});

describe("F15: ids are random and non-sequential", () => {
  it("new threads, stitches, hands, accounts and notices carry no sequential ids", async () => {
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    const meId = client.getSnapshot().me?.id ?? "";
    expect(meId).not.toMatch(/^me-\d+$/);
    const first = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(5),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    const second = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    for (const thread of [first, second]) {
      expect(thread.id).not.toMatch(/^thread-\d+$/);
      const stitch = thread.stitches[0];
      expect(stitch?.id).not.toMatch(/^stitch-\d+$/);
      expect(stitch?.hand).not.toMatch(/^hand-\d+$/);
    }
    expect(first.id).not.toBe(second.id);
    expect(first.stitches[0]?.hand).not.toBe(second.stitches[0]?.hand);
    // Ruling R9: seed ids are deterministic (derived from the seedKey)
    // so shared links resolve in any browser; runtime ids above stay
    // random. Two fresh clients agree on every seed thread id.
    const other = makeClient();
    const otherById = new Map(other.getSnapshot().threads.map((t) => [t.id, t]));
    for (const thread of client.getSnapshot().threads) {
      if (!thread.id.startsWith("thread-seed-")) continue;
      expect(otherById.has(thread.id)).toBe(true);
      const seedIndex = thread.id.slice("thread-seed-".length);
      thread.stitches.forEach((stitch, index) => {
        expect(stitch.id).toBe(`stitch-seed-${seedIndex}-${index}`);
        expect(stitch.hand).toMatch(new RegExp(`^hand-seed-${seedIndex}-`));
      });
    }
  });
});

describe("F17: tag suggestions follow the reader's languages and blocks", () => {
  it("a tag outside the reader's languages is not suggested until they read that language", async () => {
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    const threads = client.getSnapshot().threads;
    // A tag carried only by Spanish threads, so blocking it out by
    // language cannot be masked by an English carrier.
    const tag =
      threads
        .flatMap((thread) => (thread.lang === "es" ? thread.tags : []))
        .find((candidate) =>
          threads.every((thread) => thread.lang === "es" || !thread.tags.includes(candidate)),
        ) ?? "";
    expect(tag).not.toBe("");
    await client.setReadLanguages([]);
    expect(await client.suggestTags(tag)).toContain(tag);
    await client.setReadLanguages(["en"]);
    expect(await client.suggestTags(tag)).not.toContain(tag);
  });

  it("a tag on a thread opened by a blocked hand is not suggested", async () => {
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    const threads = client.getSnapshot().threads;
    // An open English thread carrying a tag no other thread carries.
    let target: (typeof threads)[number] | undefined;
    let tag = "";
    for (const thread of threads) {
      if (thread.lang !== "en" || thread.knottedAt !== null) continue;
      const unique = thread.tags.find(
        (candidate) =>
          threads.filter((other) => other.tags.includes(candidate)).length === 1,
      );
      if (unique !== undefined) {
        target = thread;
        tag = unique;
        break;
      }
    }
    expect(target).toBeDefined();
    if (target === undefined) return;
    const opening = target.stitches[0];
    expect(opening).toBeDefined();
    if (opening === undefined) return;
    await client.setReadLanguages([]);
    expect(await client.suggestTags(tag)).toContain(tag);
    await client.block({ threadId: target.id, hand: opening.hand });
    expect(await client.suggestTags(tag)).not.toContain(tag);
  });
});

describe("F20: the open-feed rotation key is a random daily secret, not the viewer", () => {
  it("the snapshot key is random, identity-free, and rotates daily", async () => {
    const client = makeClient();
    await client.signIn({ penName: "tester_one" });
    const before = client.getSnapshot().feedRotationKey ?? "";
    const me = client.getSnapshot().me;
    expect(before).not.toBe("");
    expect(before).not.toContain(me?.penName ?? "nobody");
    expect(before).not.toContain(me?.id ?? "nobody");
    client.skipToTomorrow();
    const after = client.getSnapshot().feedRotationKey ?? "";
    expect(after).not.toBe("");
    expect(after).not.toBe(before);
  });
});
