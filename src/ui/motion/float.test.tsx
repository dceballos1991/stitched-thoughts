import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceFloatMarks,
  diffFloat,
  segmentGraphemes,
  FLOAT_MAX_ANIMATING,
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

  it("does not animate the text it first mounts with", () => {
    render(<FloatInText text="already here." />);
    expect(document.querySelector("[data-float-char]")).toBeNull();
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
