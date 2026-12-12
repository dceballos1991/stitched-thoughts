import { describe, expect, it, vi } from "vitest";
import { deriveStrands, threadColors } from "@/domain/rules";
import type { HandMark, Stitch, Thread } from "@/domain/types";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  cardFileName,
  cardFooter,
  cardHeading,
  drawCard,
  planCard,
  planGrain,
  planHandMarks,
  planStitchCard,
  selectCardStitches,
  stitchCardFileName,
  stitchShareText,
  threadShareText,
  wrapText,
  type CardColours,
  type CardMeasure,
} from "./render-card";

/** Deterministic stand-in measure: half an em per serif char, wider for mono. */
const measure: CardMeasure = (text, fontPx, kind) =>
  text.length * fontPx * (kind === "mono" ? 0.6 : 0.5);

function words(count: number): string {
  return Array.from({ length: count }, () => "word").join(" ");
}

let stitchSeq = 0;
function makeStitch(
  hand: string,
  text: string,
  options?: {
    signature?: Stitch["signature"];
    penName?: string | null;
    handMark?: HandMark | null;
    parentStitchId?: string | null;
  },
): Stitch {
  stitchSeq += 1;
  return {
    id: `stitch-${stitchSeq}`,
    threadId: "thread-1",
    parentStitchId: options?.parentStitchId ?? null,
    hand,
    signature: options?.signature ?? "named",
    penName: options?.penName === undefined ? "moth light" : options.penName,
    isMine: false,
    ...(options?.handMark !== undefined ? { handMark: options.handMark } : {}),
    text,
    createdAt: "2026-12-11T10:00:00.000Z",
  };
}

const testMark: HandMark = {
  id: "mark-1",
  width: 200,
  height: 70,
  strokes: [[10, 10, 100, 10, 100, 50, 10, 50]],
  createdAt: "2026-12-11T10:00:00.000Z",
};

function makeThread(input: Stitch[], options?: Partial<Thread>): Thread {
  const stitches = input.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: input[index - 1]?.id ?? null },
  );
  const knottedAt = options?.knottedAt ?? null;
  return {
    id: "thread-1",
    form: "story",
    title: "The Night Bus",
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-12-11T09:00:00.000Z",
    knottedAt: null,
    keptByMe: false,
    stitches,
    ...options,
    strands: options?.strands ?? deriveStrands({ stitches, knottedAt }),
  };
}

describe("wrapText", () => {
  it("wraps words to the measured width", () => {
    const byChar = (text: string) => text.length;
    expect(wrapText("one two three four", 9, byChar)).toEqual(["one two", "three", "four"]);
  });

  it("keeps explicit line breaks and blank lines", () => {
    const byChar = (text: string) => text.length;
    expect(wrapText("first line\n\nsecond line", 40, byChar)).toEqual([
      "first line",
      "",
      "second line",
    ]);
  });

  it("hard-breaks a single word wider than the measure", () => {
    const byChar = (text: string) => text.length;
    const lines = wrapText("abcdefghij", 4, byChar);
    expect(lines).toEqual(["abcd", "efgh", "ij"]);
    for (const line of lines) {
      expect(byChar(line)).toBeLessThanOrEqual(4);
    }
  });
});

describe("selectCardStitches", () => {
  it("keeps whole stitches within the word budget and reports the rest", () => {
    const thread = makeThread([
      makeStitch("h1", words(60)),
      makeStitch("h2", words(60)),
      makeStitch("h3", words(60)),
    ]);
    const selected = selectCardStitches(thread, 140);
    expect(selected.stitches).toHaveLength(2);
    expect(selected.usedWords).toBe(120);
    expect(selected.hasMore).toBe(true);
    expect(selected.moreCount).toBe(1);
  });

  it("always includes the opening stitch even over budget", () => {
    const thread = makeThread([makeStitch("h1", words(150)), makeStitch("h2", words(10))]);
    const selected = selectCardStitches(thread, 140);
    expect(selected.stitches).toHaveLength(1);
    expect(selected.hasMore).toBe(true);
  });
});

describe("cardHeading and cardFileName", () => {
  it("uses the title when there is one", () => {
    const thread = makeThread([makeStitch("h1", "one two three four five six seven")]);
    expect(cardHeading(thread)).toEqual({ text: "The Night Bus", isTitle: true });
  });

  it("falls back to the opening words with an ellipsis when untitled", () => {
    const thread = makeThread(
      [makeStitch("h1", "one two three four five six seven eight")],
      { title: null },
    );
    expect(cardHeading(thread)).toEqual({
      text: "one two three four five six...",
      isTitle: false,
    });
  });

  it("builds a slugged file name from the first words", () => {
    const thread = makeThread([makeStitch("h1", "hello world")], {
      title: "The Night Bus to Halloway",
    });
    expect(cardFileName(thread)).toBe("stitched-the-night-bus-to-halloway.png");
  });
});

describe("planCard", () => {
  it("assigns seam colours by threadColors in first-stitch order", () => {
    const thread = makeThread([
      makeStitch("h1", words(10)),
      makeStitch("h2", words(10)),
      makeStitch("h1", words(10)),
      makeStitch("h3", words(10)),
    ]);
    const plan = planCard(thread, measure);
    const expected = threadColors(thread);
    expect(plan.stitches.map((block) => block.colorIndex)).toEqual([
      expected.get("h1"),
      expected.get("h2"),
      expected.get("h1"),
      expected.get("h3"),
    ]);
    expect(plan.stitches.map((block) => block.colorIndex)).toEqual([1, 2, 1, 3]);
  });

  it("cycles seam colours after six hands", () => {
    const thread = makeThread(
      ["h1", "h2", "h3", "h4", "h5", "h6", "h7"].map((hand) => makeStitch(hand, words(4))),
    );
    const plan = planCard(thread, measure);
    expect(plan.stitches.map((block) => block.colorIndex)).toEqual([1, 2, 3, 4, 5, 6, 1]);
  });

  it("uses pen names as bylines and anonymous otherwise", () => {
    const thread = makeThread([
      makeStitch("h1", words(5), { penName: "late_ferry" }),
      makeStitch("h2", words(5), { signature: "anonymous", penName: null }),
      makeStitch("h3", words(5), { signature: "named", penName: null }),
    ]);
    const plan = planCard(thread, measure);
    expect(plan.stitches.map((block) => block.byline)).toEqual([
      "late_ferry",
      "anonymous",
      "anonymous",
    ]);
    expect(plan.stitches.map((block) => block.bylineAnonymous)).toEqual([false, true, true]);
  });

  it("closes the seam with a knot only for a whole knotted thread", () => {
    const whole = makeThread([makeStitch("h1", words(20)), makeStitch("h2", words(20))], {
      knottedAt: "2026-12-11T12:00:00.000Z",
    });
    const wholePlan = planCard(whole, measure);
    expect(wholePlan.closingKnot).toBe(true);
    expect(wholePlan.closingKnotY).not.toBeNull();
    expect(wholePlan.hasMore).toBe(false);

    const openPlan = planCard(makeThread([makeStitch("h1", words(20))]), measure);
    expect(openPlan.closingKnot).toBe(false);
    expect(openPlan.dashedTailTop).not.toBeNull();
  });

  it("names the stitches left off a truncated card", () => {
    const thread = makeThread(
      [
        makeStitch("h1", words(60)),
        makeStitch("h2", words(60)),
        makeStitch("h3", words(60)),
      ],
      { knottedAt: "2026-12-11T12:00:00.000Z" },
    );
    const plan = planCard(thread, measure);
    expect(plan.hasMore).toBe(true);
    expect(plan.moreCount).toBe(1);
    expect(plan.moreLine).toBe("+ 1 more stitch · read the whole thread");
    expect(plan.closingKnot).toBe(false);
  });

  it("fits a long thread on the card above the footer", () => {
    const thread = makeThread(
      Array.from({ length: 8 }, (_, index) => makeStitch(`h${index + 1}`, words(50))),
      { knottedAt: "2026-12-11T12:00:00.000Z", title: "A Long Thread With Many Hands" },
    );
    const plan = planCard(thread, measure);
    expect(plan.width).toBe(CARD_WIDTH);
    expect(plan.height).toBe(CARD_HEIGHT);
    expect(plan.bodyBottom).toBeLessThan(plan.footerBaselineY);
    expect(plan.footerBaselineY).toBeLessThan(CARD_HEIGHT);
    expect(plan.stitches.length).toBeGreaterThan(0);
    for (const block of plan.stitches) {
      for (const line of block.lines) {
        expect(measure(line.text, plan.bodyPx, "serif")).toBeLessThanOrEqual(plan.textWidth);
      }
    }
  });

  it("preserves poem line breaks", () => {
    const thread = makeThread([makeStitch("h1", "short line\nnext line\nlast line")], {
      form: "poem",
    });
    const plan = planCard(thread, measure);
    expect(plan.stitches[0]?.lines.map((line) => line.text)).toEqual([
      "short line",
      "next line",
      "last line",
    ]);
  });

  it("counts distinct hands in the footer", () => {
    const thread = makeThread([
      makeStitch("h1", words(5)),
      makeStitch("h2", words(5)),
      makeStitch("h1", words(5)),
    ]);
    expect(cardFooter(thread)).toBe("stitched by 2 hands · stitchedthoughts.com");
    const single = makeThread([makeStitch("h1", words(5))]);
    expect(cardFooter(single)).toBe("stitched by 1 hand · stitchedthoughts.com");
  });

  it("plans hand marks only when asked, in colophon order, anonymous excluded", () => {
    const thread = makeThread(
      [
        makeStitch("h1", words(5), { penName: "heron", handMark: testMark }),
        makeStitch("h2", words(5), { signature: "anonymous", penName: null, handMark: testMark }),
        makeStitch("h3", words(5), { penName: "moth light" }),
      ],
      { knottedAt: "2026-12-11T12:00:00.000Z" },
    );
    expect(planHandMarks(thread, false)).toEqual([]);
    expect(planCard(thread, measure).handMarks).toEqual([]);

    const marks = planHandMarks(thread, true);
    expect(marks.map((m) => m.penName)).toEqual(["heron"]);
    const plan = planCard(thread, measure, { includeHandMarks: true });
    expect(plan.handMarks).toHaveLength(1);
    const placed = plan.handMarks[0];
    expect(placed?.x).toBeGreaterThanOrEqual(plan.textX);
    // Strokes scaled into card space inside the mark box.
    for (const poly of placed?.strokes ?? []) {
      for (let i = 0; i + 1 < poly.length; i += 2) {
        expect(poly[i]).toBeGreaterThanOrEqual((placed?.x ?? 0) - 0.001);
        expect(poly[i]).toBeLessThanOrEqual((placed?.x ?? 0) + (placed?.width ?? 0) + 0.001);
      }
    }
    // Label sits between the mark and the footer; body stops above the row.
    expect(placed?.labelBaselineY).toBeLessThan(plan.footerBaselineY);
    expect(plan.bodyBottom).toBeLessThan(placed?.y ?? Infinity);
  });

  it("draws hand mark outlines (smooth, blurred) only when the plan includes them", () => {
    const thread = makeThread(
      [makeStitch("h1", words(5), { penName: "heron", handMark: testMark })],
      { knottedAt: "2026-12-11T12:00:00.000Z" },
    );
    const colours: CardColours = {
      paper: "paper",
      ink: "ink-colour",
      inkSoft: "ink-soft",
      inkFaint: "ink-faint",
      rule: "rule",
      ruleStrong: "rule-strong",
      threads: ["t1", "t2", "t3", "t4", "t5", "t6"],
    };
    const fonts = { serif: "serif", mono: "monospace" };
    function mockCtx() {
      return {
        fillStyle: "",
        strokeStyle: "",
        font: "",
        textAlign: "",
        textBaseline: "",
        lineWidth: 0,
        lineCap: "",
        globalAlpha: 1,
        filter: "none",
        save: vi.fn(),
        restore: vi.fn(),
        fillRect: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        quadraticCurveTo: vi.fn(),
        closePath: vi.fn(),
        stroke: vi.fn(),
        strokeRect: vi.fn(),
        fillText: vi.fn(),
        measureText: (text: string) => ({ width: text.length * 10 }),
      };
    }

    const withMarks = mockCtx();
    drawCard(
      withMarks as unknown as CanvasRenderingContext2D,
      planCard(thread, measure, { includeHandMarks: true }),
      colours,
      fonts,
    );
    expect(withMarks.quadraticCurveTo).toHaveBeenCalled();
    expect(withMarks.fillText).toHaveBeenCalledWith("heron", expect.any(Number), expect.any(Number));
    // Blur was applied for the marks, then cleared.
    expect(withMarks.filter).toBe("none");

    const without = mockCtx();
    drawCard(
      without as unknown as CanvasRenderingContext2D,
      planCard(thread, measure),
      colours,
      fonts,
    );
    expect(without.quadraticCurveTo).not.toHaveBeenCalled();
  });

  it("plans deterministic grain", () => {
    expect(planGrain(42)).toEqual(planGrain(42));
    expect(planGrain(42).specks).toHaveLength(2200);
    expect(planGrain(42).fibres).toHaveLength(160);
  });
});

describe("narrow stitch slip", () => {
  const thread = makeThread([
    makeStitch("hand-1", words(6), { penName: "moth light" }),
    makeStitch("hand-2", words(8), { penName: "heron" }),
    makeStitch("hand-3", words(4), { signature: "anonymous", penName: null }),
  ]);

  it("plans one stitch only, headed by its place, in its own thread colour", () => {
    const second = thread.stitches[1] as Stitch;
    const plan = planStitchCard(thread, second, 2, 3, measure);
    expect(plan.heading).toBe("stitch 2 of 3");
    expect(plan.stitches).toHaveLength(1);
    expect(plan.stitches[0]?.stitchId).toBe(second.id);
    expect(plan.stitches[0]?.colorIndex).toBe(threadColors(thread).get("hand-2"));
    expect(plan.stitches[0]?.byline).toBe("heron");
    expect(plan.hasMore).toBe(false);
    expect(plan.moreLine).toBeNull();
    expect(plan.closingKnot).toBe(false);
    expect(plan.dashedTailTop).toBeNull();
    expect(plan.footer).toBe("stitch 2 of 3 · stitchedthoughts.com");
  });

  it("keeps an anonymous byline anonymous on the slip", () => {
    const third = thread.stitches[2] as Stitch;
    const plan = planStitchCard(thread, third, 3, 3, measure);
    expect(plan.stitches[0]?.byline).toBe("anonymous");
    expect(plan.stitches[0]?.bylineAnonymous).toBe(true);
  });

  it("names the slip file by its place", () => {
    expect(stitchCardFileName(2, 3)).toBe("stitched-stitch-2-of-3.png");
  });
});

describe("share texts", () => {
  const thread = makeThread([
    makeStitch("hand-1", "eleven forty, and the last passenger climbs aboard.", { penName: "late_ferry" }),
    makeStitch("hand-2", "the bus sighs at the corner.", { signature: "anonymous", penName: null }),
  ]);
  const url = "https://stitched.example/t/thread-1";

  it("copies a whole thread as heading, stitches with bylines, and link", () => {
    expect(threadShareText(thread, url)).toBe(
      [
        "The Night Bus",
        "",
        "eleven forty, and the last passenger climbs aboard.",
        "— late_ferry",
        "",
        "the bus sighs at the corner.",
        "— anonymous",
        "",
        url,
      ].join("\n"),
    );
  });

  it("copies one stitch narrowly, as authored", () => {
    const second = thread.stitches[1] as Stitch;
    expect(stitchShareText(second, 2, 2, url)).toBe(
      ["stitch 2 of 2", "", "the bus sighs at the corner.", "— anonymous", "", url].join("\n"),
    );
  });
});
