import { describe, expect, it } from "vitest";
import type { Me, Stitch, Thread } from "@/domain/types";
import {
  defaultEndId,
  diagramModel,
  firstUnseenOnPath,
  forkAfterIndex,
  forkTabs,
  isSplit,
  isSplitStitch,
  resolveStrand,
  strandLengthLabel,
  strandOfFirstUnseen,
  strandViews,
} from "./model";

const NOW = "2026-12-12T12:00:00.000Z";
function at(minutes: number): string {
  return new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
}

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "loom-1",
    parentStitchId: null,
    hand: "hand-a",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "Some words from a stranger in the shed.",
    createdAt: at(600),
    ...partial,
  };
}

function makeMe(partial: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "wren",
    keptDates: [],
    wordsUsedToday: 0,
    claimed: true,
    spoolByUnit: { word: 0, char: 0 },
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...partial,
  };
}

/**
 * A maximal thread in miniature: a shared trunk of three, then the
 * first strand runs five more (eight long, knotted), while a second
 * split inside the sibling subtree makes three strands in all.
 * Publish order is array order; s11 landed last.
 */
function maximalThread(): Thread {
  const stitches: Stitch[] = [
    makeStitch({ id: "s1", hand: "hand-a", text: "When the loom stayed standing in the shed." }),
    makeStitch({ id: "s2", hand: "hand-b", parentStitchId: "s1", text: "We were going to strip it for firewood." }),
    makeStitch({ id: "s3", hand: "hand-c", parentStitchId: "s2", text: "So we left it strung and sat with tea." }),
    makeStitch({ id: "s4", hand: "hand-d", parentStitchId: "s3", text: "I chose the waiting and wove one row." }),
    makeStitch({ id: "s5", hand: "hand-e", parentStitchId: "s4", text: "I unmade it instead row by row." }),
    makeStitch({ id: "s6", hand: "hand-a", parentStitchId: "s5", text: "By the third evening the floor was soft." }),
    makeStitch({ id: "s7", hand: "hand-b", parentStitchId: "s6", text: "Autumn came with the warp still up." }),
    makeStitch({ id: "s8", hand: "hand-c", parentStitchId: "s7", text: "In spring i wove the last row and tied it off." }),
    makeStitch({ id: "s9", hand: "hand-d", parentStitchId: "s3", text: "I took the third way which is slower." }),
    makeStitch({ id: "s10", hand: "hand-e", parentStitchId: "s9", text: "The entries are plain morning shed threads white." }),
    makeStitch({ id: "s11", hand: "hand-f", parentStitchId: "s9", text: "Winter closed the shed door on its own gently." }),
  ];
  return {
    id: "loom-1",
    form: "story",
    title: "What the Loom Kept",
    seed: null,
    tags: ["loom"],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: at(3000),
    knottedAt: null,
    keptByMe: false,
    stitches,
    strands: [
      { endStitchId: "s8", length: 8, knotted: true },
      { endStitchId: "s10", length: 5, knotted: false },
      { endStitchId: "s11", length: 5, knotted: false },
    ],
  };
}

describe("strandViews", () => {
  it("lists every strand in creation order with visible lengths and knots", () => {
    const thread = maximalThread();
    const views = strandViews(thread, null);
    expect(views.map((view) => view.ref.endStitchId)).toEqual(["s8", "s10", "s11"]);
    expect(views.map((view) => view.ref.length)).toEqual([8, 5, 5]);
    expect(views.map((view) => view.ref.knotted)).toEqual([true, false, false]);
    expect(views[0]?.path.map((stitch) => stitch.id)).toEqual([
      "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8",
    ]);
    expect(isSplit(views)).toBe(true);
  });

  it("reads an unsplit thread as exactly one strand", () => {
    const thread = maximalThread();
    const linear: Thread = {
      ...thread,
      stitches: thread.stitches.slice(0, 3),
      strands: [{ endStitchId: "s3", length: 3, knotted: false }],
    };
    const views = strandViews(linear, null);
    expect(views).toHaveLength(1);
    expect(isSplit(views)).toBe(false);
    expect(forkAfterIndex(views)).toBe(-1);
  });

  it("blocking a mid-thread hand never invents a split", () => {
    const thread = maximalThread();
    const linear: Thread = {
      ...thread,
      id: "lin-1",
      stitches: [
        makeStitch({ id: "l1", threadId: "lin-1", hand: "hand-a" }),
        makeStitch({ id: "l2", threadId: "lin-1", hand: "hand-b", parentStitchId: "l1" }),
        makeStitch({ id: "l3", threadId: "lin-1", hand: "hand-c", parentStitchId: "l2" }),
      ],
      strands: [{ endStitchId: "l3", length: 3, knotted: false }],
    };
    const me = makeMe({ blockedHands: [{ threadId: "lin-1", hand: "hand-b" }] });
    const views = strandViews(linear, me);
    expect(views).toHaveLength(1);
    expect(views[0]?.path.map((stitch) => stitch.id)).toEqual(["l1", "l3"]);
    expect(isSplit(views)).toBe(false);
  });

  it("hides blocked hands from the geometry but keeps whole-thread knots", () => {
    const thread = maximalThread();
    const me = makeMe({
      blockedHands: [{ threadId: "loom-1", hand: "hand-d" }],
    });
    const views = strandViews(thread, me);
    const handed = views.flatMap((view) => view.path.map((stitch) => stitch.hand));
    expect(handed).not.toContain("hand-d");
    expect(views.find((view) => view.ref.endStitchId === "s8")?.ref.knotted).toBe(true);
  });
});

describe("resolveStrand and defaultEndId", () => {
  it("resolves a named end, and falls back to the most recent stitch's strand", () => {
    const thread = maximalThread();
    const views = strandViews(thread, null);
    expect(resolveStrand(thread, null, views, "s10")?.ref.endStitchId).toBe("s10");
    expect(defaultEndId(thread, null, views)).toBe("s11");
    expect(resolveStrand(thread, null, views, null)?.ref.endStitchId).toBe("s11");
    expect(resolveStrand(thread, null, views, "nope")?.ref.endStitchId).toBe("s11");
    expect(resolveStrand(thread, null, views, undefined)?.ref.endStitchId).toBe("s11");
  });

  it("the default follows recency, not creation order", () => {
    const thread = maximalThread();
    // Reorder publish order so the first-created strand grows last:
    // same tree and creation order, but s8 is the most recent stitch.
    const byId = new Map(thread.stitches.map((stitch) => [stitch.id, stitch]));
    const order = ["s1", "s2", "s3", "s4", "s5", "s6", "s9", "s10", "s11", "s7", "s8"];
    const reordered: Thread = {
      ...thread,
      stitches: order.map((id) => byId.get(id) as Stitch),
    };
    const views = strandViews(reordered, null);
    expect(views.map((view) => view.ref.endStitchId)).toEqual(["s8", "s10", "s11"]);
    expect(defaultEndId(reordered, null, views)).toBe("s8");
    expect(resolveStrand(reordered, null, views, null)?.ref.endStitchId).toBe("s8");
  });
});

describe("fork chooser geometry", () => {
  it("stands after the last shared stitch", () => {
    const views = strandViews(maximalThread(), null);
    expect(forkAfterIndex(views)).toBe(2);
  });

  it("tabs carry each ending's lead, length, knot state and dyes", () => {
    const thread = maximalThread();
    const views = strandViews(thread, null);
    const tabs = forkTabs(thread, views);
    expect(tabs.map((tab) => tab.endStitchId)).toEqual(["s8", "s10", "s11"]);
    expect(tabs[0]?.lead).toBe("In spring i wove the...");
    expect(tabs[0]?.length).toBe(8);
    expect(tabs[0]?.knotted).toBe(true);
    // Dyes past the shared trunk only (F19): the first three are shared.
    expect(tabs[0]?.colors).toEqual([4, 5, 1, 2, 3]);
    expect(tabs[1]?.colors).toEqual([4, 5]);
    expect(tabs[2]?.colors).toEqual([4, 6]);
    expect(tabs[1]?.knotted).toBe(false);
  });

  it("labels a sole stitch in the singular", () => {
    expect(strandLengthLabel(1)).toBe("1 stitch.");
    expect(strandLengthLabel(8)).toBe("8 stitches.");
  });

  it("names split stitches by their visible continuations", () => {
    const thread = maximalThread();
    expect(isSplitStitch(thread, null, "s3")).toBe(true);
    expect(isSplitStitch(thread, null, "s9")).toBe(true);
    expect(isSplitStitch(thread, null, "s4")).toBe(false);
    expect(isSplitStitch(thread, null, "s8")).toBe(false);
  });
});

describe("diagram model", () => {
  it("hands carry parent links and whole-thread colours", () => {
    const thread = maximalThread();
    const views = strandViews(thread, null);
    const model = diagramModel(thread, null, views);
    // ST1's real DiagramStrand shape: whole paths with hand and words,
    // one per strand in creation order, knots from the served refs.
    expect(model.strands.map((strand) => strand.endStitchId)).toEqual(["s8", "s10", "s11"]);
    expect(model.strands.map((strand) => strand.knotted)).toEqual([true, false, false]);
    expect(model.strands[0]?.stitches.map((stitch) => stitch.id)).toEqual([
      "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8",
    ]);
    expect(model.strands[1]?.stitches.map((stitch) => stitch.id)).toEqual(["s1", "s2", "s3", "s9", "s10"]);
    expect(model.strands[2]?.stitches[4]).toEqual({
      id: "s11",
      parentStitchId: "s9",
      hand: "hand-f",
      text: "Winter closed the shed door on its own gently.",
    });
    // `hands` is the whole-thread hand -> colour map (ST1's contract).
    expect(model.hands.get("hand-a")).toBe(1);
    expect(model.hands.get("hand-d")).toBe(4);
    expect(model.hands.get("hand-f")).toBe(6);
    expect([...model.hands.keys()].sort()).toEqual([
      "hand-a", "hand-b", "hand-c", "hand-d", "hand-e", "hand-f",
    ]);
  });

  it("a blocked hand never draws, and the strands keep whole-thread knots", () => {
    const thread = maximalThread();
    const me = makeMe({ blockedHands: [{ threadId: "loom-1", hand: "hand-d" }] });
    const views = strandViews(thread, me);
    const model = diagramModel(thread, me, views);
    const drawn = model.strands.flatMap((strand) => strand.stitches);
    expect(drawn.map((stitch) => stitch.id)).not.toContain("s4");
    expect(drawn.map((stitch) => stitch.id)).not.toContain("s9");
    expect(drawn.some((stitch) => stitch.hand === "hand-d")).toBe(false);
    expect(model.strands.find((strand) => strand.endStitchId === "s8")?.knotted).toBe(true);
    // Colours stay whole-thread ranks so visible dyes match the seam.
    expect(model.hands.get("hand-e")).toBe(5);
  });
});

describe("new since, along the strand", () => {
  it("the rule sits on the strand holding the first unseen stitch only", () => {
    const thread = maximalThread();
    const views = strandViews(thread, null);
    // I last read up to s9 (in publish order, index 8): s10 and s11 are new.
    const me = makeMe({ lastReadStitchIds: { "loom-1": "s9" } });
    const strand2 = views.find((view) => view.ref.endStitchId === "s10");
    const strand3 = views.find((view) => view.ref.endStitchId === "s11");
    const strand1 = views.find((view) => view.ref.endStitchId === "s8");
    expect(strand2 && firstUnseenOnPath(thread, me, strand2.path)).toBe(4);
    expect(strand3 && firstUnseenOnPath(thread, me, strand3.path)).toBe(4);
    expect(strand1 && firstUnseenOnPath(thread, me, strand1.path)).toBeNull();
    expect(strandOfFirstUnseen(thread, me, views)).toBe("s10");
  });

  it("nothing is new signed out, or when the marker is the last stitch", () => {
    const thread = maximalThread();
    const views = strandViews(thread, null);
    const me = makeMe({ lastReadStitchIds: { "loom-1": "s11" } });
    expect(firstUnseenOnPath(thread, me, views[0]?.path ?? [])).toBeNull();
    expect(strandOfFirstUnseen(thread, me, views)).toBeNull();
    expect(firstUnseenOnPath(thread, null, views[0]?.path ?? [])).toBeNull();
    expect(strandOfFirstUnseen(thread, null, views)).toBeNull();
  });
});
