import { describe, expect, it } from "vitest";
import type { Stitch, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { dailyShareDateLabel, dailyShareText } from "./daily-share";

const HEAD = "the ferry was late again, and";

function opening(overrides: Partial<Stitch> = {}): Stitch {
  return {
    id: "s-open",
    threadId: "t-line",
    parentStitchId: null,
    hand: "hand-me",
    signature: "anonymous",
    penName: null,
    isMine: true,
    text: "we waited under the awning",
    createdAt: "2026-12-12T09:00:00.000Z",
    ...overrides,
  };
}

function lineThread(overrides: Partial<Thread> = {}): Thread {
  const base: Thread = {
    id: "t-line",
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: "en-017",
    dailyLineHead: "the receipt in her pocket listed the total before",
    createdAt: "2026-12-12T09:00:00.000Z",
    knottedAt: null,
    keptByMe: false,
    stitches: [opening()],
    strands: [],
    ...overrides,
  };
  const stitches = base.stitches.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: base.stitches[index - 1]?.id ?? null },
  );
  return {
    ...base,
    stitches,
    strands: overrides.strands ?? deriveStrands({ stitches, knottedAt: base.knottedAt }),
  };
}

describe("dailyShareDateLabel", () => {
  it("reads the local day and month in lowercase", () => {
    expect(dailyShareDateLabel("2026-12-12T09:00:00.000Z")).toMatch(/^\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/);
    expect(dailyShareDateLabel("not a date")).toBe("");
  });
});

describe("dailyShareText", () => {
  it("quotes only the shared line for an anonymous opening, still open", () => {
    const text = dailyShareText(lineThread(), { headText: HEAD });
    const lines = text.split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^stitched thoughts · \d{1,2} \w{3} · today's line$/);
    expect(lines[1]).toBe(`"${HEAD}"`);
    expect(lines[2]).toBe("you continued · fragment · still open");
    expect(lines[3]).toBe("read the whole thread · stitchedthoughts.com/t/t-line");
    /* The writer's own stitch words never travel in the artifact. */
    expect(text).not.toContain("we waited under the awning");
  });

  it("names a named opening and keeps the form", () => {
    const thread = lineThread({
      form: "story",
      stitches: [opening({ signature: "named", penName: "moth light" })],
    });
    expect(dailyShareText(thread, { headText: HEAD }).split("\n")[2]).toBe(
      "you continued as moth light · story · still open",
    );
  });

  it("reads knotted with the hand count once the thread knots", () => {
    const thread = lineThread({
      knottedAt: "2026-12-13T09:00:00.000Z",
      stitches: [
        opening(),
        opening({ id: "s-2", hand: "hand-two", isMine: false, signature: "named", penName: "heron" }),
        opening({ id: "s-3", hand: "hand-three", isMine: false, signature: "named", penName: "wren" }),
        opening({ id: "s-4", hand: "hand-four", isMine: false, signature: "named", penName: "sol" }),
        opening({ id: "s-5", hand: "hand-me", signature: "anonymous" }),
      ],
    });
    expect(dailyShareText(thread, { headText: HEAD }).split("\n")[2]).toBe(
      "you continued · fragment · knotted · 4 hands",
    );
  });

  it("adds the seed clause only when the opening places the seed", () => {
    const withSeed = lineThread({
      seed: "mending",
      stitches: [opening({ text: "the mending started before dawn" })],
    });
    expect(dailyShareText(withSeed, { headText: HEAD, seedWord: "mending" }).split("\n")[2]).toBe(
      "you continued · fragment · still open · seed mending fell near the close.",
    );

    const without = lineThread({ stitches: [opening({ text: "the ferry horn sounded twice" })] });
    expect(dailyShareText(without, { headText: HEAD, seedWord: "mending" })).not.toContain("fell near the close");

    /* The thread's own stored seed answers when no seed word is passed. */
    expect(dailyShareText(withSeed, { headText: HEAD }).split("\n")[2]).toContain("seed mending fell near the close.");
  });

  it("uses the caller's host for the reading link", () => {
    const text = dailyShareText(lineThread(), { headText: HEAD, host: "localhost:4452" });
    expect(text.split("\n")[3]).toBe("read the whole thread · localhost:4452/t/t-line");
  });

  it("never quotes later stitches either", () => {
    const thread = lineThread({
      stitches: [
        opening(),
        opening({ id: "s-2", hand: "hand-two", isMine: false, text: "a quiet word from the pier" }),
      ],
    });
    const text = dailyShareText(thread, { headText: HEAD });
    expect(text).not.toContain("quiet word from the pier");
    expect(text).not.toContain("we waited under the awning");
  });
});
