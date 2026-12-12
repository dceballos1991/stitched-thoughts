import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { feedCardForThread } from "@/domain/rules";
import type { Stitch, Thread } from "@/domain/types";
import { ForkRail, forkRailFromCard, forkRailFromThread } from "./fork-rail";

/*
 * The rail forks (strands in the feed, prototype a): a split card's
 * seam parts below its last shown stitch into one dyed strand per
 * ending. The fork's colours are the ending hands' per-thread ranks
 * — the same dyes the thread page diagram's tassels wear.
 */

const NOW = "2026-12-11T12:00:00.000Z";

function stitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "fork-1",
    parentStitchId: null,
    hand: "hand-a",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "Some words from a stranger.",
    createdAt: NOW,
    ...partial,
  };
}

/* Two strands after the opening: hand-b's way ends at s2, hand-d's
   (the most recent, hence the card's default) at s4. First-appearance
   ranks: a=0, b=1, c=2, d=3, so the endings dye thread-2 and thread-4. */
const splitThread: Thread = {
  id: "fork-1",
  form: "story",
  title: "Forked",
  seed: null,
  tags: [],
  lang: "en",
  dailyLineId: null,
  dailyLineHead: null,
  createdAt: NOW,
  knottedAt: null,
  keptByMe: false,
  stitches: [
    stitch({ id: "s1" }),
    stitch({ id: "s2", parentStitchId: "s1", hand: "hand-b" }),
    stitch({ id: "s3", parentStitchId: "s1", hand: "hand-c" }),
    stitch({ id: "s4", parentStitchId: "s3", hand: "hand-d" }),
  ],
  strands: [
    { endStitchId: "s2", length: 2, knotted: true },
    { endStitchId: "s4", length: 3, knotted: false },
  ],
};

const plainThread: Thread = {
  ...splitThread,
  id: "fork-plain",
  stitches: [
    stitch({ id: "p1", threadId: "fork-plain" }),
    stitch({ id: "p2", threadId: "fork-plain", parentStitchId: "p1", hand: "hand-b" }),
  ],
  strands: [{ endStitchId: "p2", length: 2, knotted: false }],
};

afterEach(() => {
  cleanup();
});

describe("forkRailFromCard", () => {
  it("lists every parting strand in creation order, the default lit", () => {
    const card = feedCardForThread(splitThread, splitThread.stitches);
    expect(forkRailFromCard(card)).toEqual([
      { endStitchId: "s2", knotted: true, isDefault: false },
      { endStitchId: "s4", knotted: false, isDefault: true },
    ]);
  });

  it("is null on an unsplit card", () => {
    const card = feedCardForThread(plainThread, plainThread.stitches);
    expect(forkRailFromCard(card)).toBeNull();
  });
});

describe("forkRailFromThread", () => {
  it("reads the whole thread's strands, the reading default lit", () => {
    expect(forkRailFromThread(splitThread, null)).toEqual([
      { endStitchId: "s2", knotted: true, isDefault: false },
      { endStitchId: "s4", knotted: false, isDefault: true },
    ]);
  });

  it("is null on an unsplit thread", () => {
    expect(forkRailFromThread(plainThread, null)).toBeNull();
  });
});

describe("ForkRail", () => {
  it("draws one tasselled strand per ending, tied only where knotted", () => {
    const strands = forkRailFromThread(splitThread, null);
    expect(strands).not.toBeNull();
    const { container } = render(<ForkRail strands={strands ?? []} />);
    const svg = container.querySelector("[data-fork-rail]");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    const drawn = [...container.querySelectorAll("[data-fork-strand]")];
    // Neutral ink (founder): strands are never dyed in the feed.
    expect(drawn.every((g) => g.getAttribute("data-thread") === null)).toBe(true);
    expect(container.querySelectorAll(".stroke-thread, .fill-thread")).toHaveLength(0);
    expect(drawn.map((g) => g.getAttribute("data-knotted"))).toEqual(["true", "false"]);
    // One tied bead (the knotted strand), three tassel ticks per strand.
    expect(container.querySelectorAll("[data-fork-bead]")).toHaveLength(1);
    expect(svg?.querySelectorAll("line")).toHaveLength(1 + 2 * 3);
  });
});
