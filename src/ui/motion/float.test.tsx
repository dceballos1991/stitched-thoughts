import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceFloatMarks,
  diffFloat,
  segmentFloatWords,
  segmentGraphemes,
  FLOAT_MAX_ANIMATING,
  FLOAT_WORD_SEGMENT_MAX,
  type FloatMarks,
} from "./float-core";
import { FloatInText, FloatTextarea, useAutoType } from "./index";

describe("segmentGraphemes", () => {
  it("keeps user-perceived characters whole", () => {
    expect(segmentGraphemes("a霧🇯🇵")).toEqual(["a", "霧", "🇯🇵"]);
    expect(segmentGraphemes("e\u0301x")).toEqual(["e\u0301", "x"]);
    expect(segmentGraphemes("👨‍👩‍👧")).toEqual(["👨‍👩‍👧"]);
    expect(segmentGraphemes("")).toEqual([]);
  });
});

describe("diffFloat", () => {
  it("finds an append, a mid-text insert, a replacement and a deletion", () => {
    expect(diffFloat("harbou", "harbour")).toEqual({ at: 6, inserted: ["r"], deleted: 0 });
    expect(diffFloat("hbr", "habr")).toEqual({ at: 1, inserted: ["a"], deleted: 0 });
    expect(diffFloat("the cat", "the dog")).toEqual({ at: 4, inserted: ["d", "o", "g"], deleted: 3 });
    expect(diffFloat("harbour", "harbou")).toEqual({ at: 6, inserted: [], deleted: 1 });
    expect(diffFloat("", "霧の夜")).toEqual({ at: 0, inserted: ["霧", "の", "夜"], deleted: 0 });
    expect(diffFloat("same", "same")).toEqual({ at: 4, inserted: [], deleted: 0 });
  });
});

describe("advanceFloatMarks", () => {
  const mark = (id: number) => ({ id, order: 0 });

  it("shifts marks after an edit and drops marks in the replaced range", () => {
    const before: FloatMarks = new Map([
      [0, mark(1)],
      [5, mark(2)],
      [8, mark(3)],
    ]);
    const { marks } = advanceFloatMarks(before, { at: 4, inserted: ["x", "y"], deleted: 2 }, 10);
    expect(marks.get(0)?.id).toBe(1);
    expect([...marks.values()].some((m) => m.id === 2)).toBe(false);
    expect(marks.get(8)?.id).toBe(3);
    expect(marks.get(4)?.id).toBe(10);
    expect(marks.get(5)?.id).toBe(11);
  });

  it("never wraps whitespace and caps a huge paste", () => {
    const spaced = advanceFloatMarks(new Map(), { at: 0, inserted: ["a", " ", "b"], deleted: 0 }, 1);
    expect([...spaced.marks.keys()].sort()).toEqual([0, 2]);

    const paste = advanceFloatMarks(
      new Map(),
      { at: 0, inserted: Array.from({ length: 500 }, () => "x"), deleted: 0 },
      1,
    );
    expect(paste.marks.size).toBe(FLOAT_MAX_ANIMATING);
  });
});

describe("FloatInText", () => {
  it("wraps only the newly inserted grapheme, then settles it away", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<FloatInText text="harbou" />);
      rerender(<FloatInText text="harbour" />);
      const span = document.querySelector("[data-float-char]");
      expect(span?.textContent).toBe("r");
      act(() => {
        vi.advanceTimersByTime(800);
      });
      expect(document.querySelector("[data-float-char]")).toBeNull();
      expect(screen.getByText("harbour")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps floating new letters through a long fast burst (marks expire on their own)", () => {
    vi.useFakeTimers();
    try {
      let text = "";
      const { rerender } = render(<FloatInText text={text} />);
      // 120 letters at 40ms apart: far past FLOAT_MAX_ANIMATING (48) without a pause.
      for (let i = 0; i < 120; i += 1) {
        text += "abcdefghij"[i % 10];
        rerender(<FloatInText text={text} />);
        act(() => {
          vi.advanceTimersByTime(40);
        });
      }
      const last = [...document.querySelectorAll("[data-float-char]")].at(-1);
      expect(last?.textContent).toBe(text.at(-1));
      // only the recent letters are still live, never the whole burst
      expect(document.querySelectorAll("[data-float-char]").length).toBeLessThan(48);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("does not animate the text it first mounts with", () => {
    render(<FloatInText text="already here." />);
    expect(document.querySelector("[data-float-char]")).toBeNull();
  });
});

describe("segmentFloatWords", () => {
  const markAt = (...indices: number[]): FloatMarks =>
    new Map(indices.map((index, i) => [index, { id: i + 1, order: 0 }]));

  it("holds a half-arrived word (settled chars plus a live mark) as one segment", () => {
    /* "and the gulls": the "n" at index 1 floats in over settled "a". */
    const graphemes = segmentGraphemes("and the gulls");
    expect(segmentFloatWords(graphemes, markAt(1))).toEqual([
      { kind: "word", graphemes: ["a", "n", "d"], start: 0 },
      { kind: "text", text: " the gulls" },
    ]);
  });

  it("keeps punctuation with its word and whitespace as plain text", () => {
    const graphemes = segmentGraphemes("open, then\nclosed.");
    expect(segmentFloatWords(graphemes, markAt(11))).toEqual([
      { kind: "text", text: "open, then\n" },
      { kind: "word", graphemes: ["c", "l", "o", "s", "e", "d", "."], start: 11 },
    ]);
  });

  it("chunks a long pasted token at the cap so it can still wrap", () => {
    const token = "x".repeat(FLOAT_WORD_SEGMENT_MAX * 2 + 3);
    const graphemes = segmentGraphemes(token);
    const marks = new Map(graphemes.map((_, i) => [i, { id: i + 1, order: 0 }]));
    const words = segmentFloatWords(graphemes, marks).filter((s) => s.kind === "word");
    expect(words.map((s) => (s.kind === "word" ? s.graphemes.length : 0))).toEqual([
      FLOAT_WORD_SEGMENT_MAX,
      FLOAT_WORD_SEGMENT_MAX,
      3,
    ]);
    /* A mark only in the tail chunk leaves the head as settled text. */
    const tail = segmentFloatWords(graphemes, markAt(graphemes.length - 1));
    expect(tail[0]).toEqual({ kind: "text", text: "x".repeat(FLOAT_WORD_SEGMENT_MAX * 2) });
    expect(tail[1]?.kind).toBe("word");
  });

  it("groups RTL words whole, in logical order", () => {
    const graphemes = segmentGraphemes("שלום עולם");
    expect(segmentFloatWords(graphemes, markAt(5))).toEqual([
      { kind: "text", text: "שלום " },
      { kind: "word", graphemes: ["ע", "ו", "ל", "ם"], start: 5 },
    ]);
  });
});

describe("word wrappers in the float render", () => {
  it("puts every floating char inside a nowrap word wrapper, never a direct break opportunity", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<FloatInText text="a" />);
      rerender(<FloatInText text="and the gulls" />);
      const chars = [...document.querySelectorAll<HTMLElement>("[data-float-char]")];
      expect(chars.length).toBeGreaterThan(0);
      for (const char of chars) {
        const word = char.closest("[data-float-word]");
        expect(word, `char ${char.textContent} sits in a word wrapper`).not.toBeNull();
        expect(word?.className).toContain("inline-block");
        expect(word?.className).toContain("whitespace-nowrap");
        /* The break would have split "and" after "a": the wrapper holds
           the settled "a" and the floating "n" together. */
        if (char.textContent === "n") {
          expect(word?.textContent).toBe("and");
        }
      }
      /* Whitespace between words stays plain text — the only place a
         line may break. */
      expect(document.querySelectorAll("[data-float-word]")).toHaveLength(3);
      expect(document.body.textContent).toContain("and the gulls");
    } finally {
      vi.useRealTimers();
    }
  });

  it("wraps a pasted long token in capped word units, whole words after spaces", () => {
    vi.useFakeTimers();
    try {
      const token = "y".repeat(40);
      const { rerender } = render(<FloatInText text="" />);
      rerender(<FloatInText text={`see ${token} now`} />);
      const words = [...document.querySelectorAll("[data-float-word]")].map((n) => n.textContent ?? "");
      expect(words).toContain("see");
      expect(words).toContain("now");
      const tokenWords = words.filter((w) => /^y+$/.test(w));
      expect(tokenWords.map((w) => w.length)).toEqual([16, 16, 8]);
      for (const char of document.querySelectorAll("[data-float-char]")) {
        expect(char.closest("[data-float-word]")).not.toBeNull();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

function ControlledFloat() {
  const [value, setValue] = useState("");
  return (
    <FloatTextarea
      aria-label="float demo"
      float
      value={value}
      onValueChange={(next) => setValue(next)}
      placeholder="begin…"
    />
  );
}

describe("FloatTextarea", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    })) as typeof window.matchMedia;
  });

  afterEach(() => {
    cleanup();
    window.matchMedia = originalMatchMedia;
  });

  it("paints a mirror span for the just-typed character over the native textarea", async () => {
    const user = userEvent.setup();
    render(<ControlledFloat />);
    const area = screen.getByLabelText("float demo");
    await user.click(area);
    await user.keyboard("ab");
    expect(screen.getByDisplayValue("ab")).toBeTruthy();
    const spans = [...document.querySelectorAll("[data-float-char]")].map((n) => n.textContent);
    expect(spans).toContain("b");
  });

  it("renders the plain textarea when float is off", async () => {
    const user = userEvent.setup();
    render(<FloatTextarea aria-label="plain demo" float={false} />);
    const area = screen.getByLabelText("plain demo");
    await user.click(area);
    await user.keyboard("x");
    expect(document.querySelector("[data-float-char]")).toBeNull();
  });

  it("renders the plain textarea under reduced motion, however it is asked", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    })) as typeof window.matchMedia;
    const user = userEvent.setup();
    render(<ControlledFloat />);
    const area = screen.getByLabelText("float demo");
    await user.click(area);
    await user.keyboard("ab");
    expect(screen.getByDisplayValue("ab")).toBeTruthy();
    expect(document.querySelector("[data-float-char]")).toBeNull();
  });

  it("leaves no settle timer behind on unmount", () => {
    vi.useFakeTimers();
    try {
      const { rerender, unmount } = render(<FloatInText text="harbou" />);
      rerender(<FloatInText text="harbour" />);
      expect(document.querySelector("[data-float-char]")?.textContent).toBe("r");
      unmount();
      /* The settle timer was cleared with the component: advancing the
         clock settles nothing and warns about nothing. */
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(document.querySelector("[data-float-char]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

function AutoTyped() {
  const text = useAutoType(["ab.", "cd"], { typeMs: 10, eraseMs: 10, holdMs: 100, gapMs: 50 });
  return <p data-testid="auto">{text}</p>;
}

describe("useAutoType", () => {
  it("starts empty, types grapheme by grapheme, holds, erases and moves on", () => {
    vi.useFakeTimers();
    try {
      render(<AutoTyped />);
      expect(screen.getByTestId("auto").textContent).toBe("");
      act(() => {
        vi.advanceTimersByTime(50);
      });
      expect(screen.getByTestId("auto").textContent).toBe("a");
      act(() => {
        vi.advanceTimersByTime(25);
      });
      expect("ab.".startsWith(screen.getByTestId("auto").textContent ?? "")).toBe(true);
      /* Poll in small steps: somewhere in the next cycles the loop
         types the second sentence whole. */
      let sawSecond = false;
      for (let i = 0; i < 200 && !sawSecond; i += 1) {
        act(() => {
          vi.advanceTimersByTime(10);
        });
        sawSecond = screen.getByTestId("auto").textContent === "cd";
      }
      expect(sawSecond).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("stops cleanly on unmount", () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(<AutoTyped />);
      act(() => {
        vi.advanceTimersByTime(70);
      });
      unmount();
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(document.querySelector("[data-testid='auto']")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
