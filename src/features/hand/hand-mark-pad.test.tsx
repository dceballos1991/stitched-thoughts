import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { HandMarkPad, type HandMarkDraft } from "./hand-mark-pad";
import { buildHandMark } from "./stroke";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A pointer event with an explicit clock, so measured speed is deterministic. */
function dispatchPointer(
  surface: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  x: number,
  y: number,
  t: number,
  pointerId = 7,
) {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  Object.defineProperty(event, "timeStamp", { value: t });
  act(() => {
    surface.dispatchEvent(event);
  });
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 600,
    height: 200,
    right: 600,
    bottom: 200,
    toJSON: () => ({}),
  } as DOMRect);
});

function drawStroke(surface: HTMLElement, y: number, x0 = 60, x1 = 540) {
  fireEvent.pointerDown(surface, { pointerId: 7, pointerType: "mouse", clientX: x0, clientY: y });
  fireEvent.pointerMove(surface, { pointerId: 7, pointerType: "mouse", clientX: (x0 + x1) / 2, clientY: y + 34 });
  fireEvent.pointerMove(surface, { pointerId: 7, pointerType: "mouse", clientX: x1, clientY: y + 4 });
  fireEvent.pointerUp(surface, { pointerId: 7, pointerType: "mouse", clientX: x1, clientY: y + 4 });
}

function keepButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "use this mark" }) as HTMLButtonElement;
}

describe("HandMarkPad", () => {
  it("keeps a drawn stroke and saves a normalised quantised mark", async () => {
    const onSave = vi.fn();
    render(<HandMarkPad onSave={onSave} onCancel={() => {}} />);
    expect(keepButton().disabled).toBe(true);

    drawStroke(screen.getByTestId("hand-mark-pad"), 90);
    expect(keepButton().disabled).toBe(false);

    await userEvent.setup().click(keepButton());
    expect(onSave).toHaveBeenCalledTimes(1);
    const mark = onSave.mock.calls[0][0] as HandMarkDraft;
    expect(mark.width).toBe(200);
    expect(mark.height).toBe(70);
    expect(mark.strokes.length).toBeGreaterThan(0);
    for (const poly of mark.strokes) {
      expect(poly.length).toBeGreaterThanOrEqual(6);
      for (const v of poly) expect(Math.abs(v * 10 - Math.round(v * 10))).toBeLessThan(1e-9);
    }
  });

  it("undoes the last stroke and starts over", async () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} />);
    const surface = screen.getByTestId("hand-mark-pad");
    drawStroke(surface, 80);
    drawStroke(surface, 120);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "undo stroke" }));
    expect(keepButton().disabled).toBe(false);

    await user.click(screen.getByRole("button", { name: "undo stroke" }));
    expect(keepButton().disabled).toBe(true);

    drawStroke(surface, 100);
    await user.click(screen.getByRole("button", { name: "start over" }));
    expect(keepButton().disabled).toBe(true);
  });

  it("discards an accidental tap instead of spending a stroke", async () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} />);
    const surface = screen.getByTestId("hand-mark-pad");
    fireEvent.pointerDown(surface, { pointerId: 3, pointerType: "mouse", clientX: 300, clientY: 100 });
    fireEvent.pointerUp(surface, { pointerId: 3, pointerType: "mouse", clientX: 300, clientY: 100 });
    expect(keepButton().disabled).toBe(true);
    expect(screen.queryByText("that's enough ink.")).toBeNull();
  });

  it("stops taking ink after six strokes and says so quietly", async () => {
    const onSave = vi.fn();
    render(<HandMarkPad onSave={onSave} onCancel={() => {}} />);
    const surface = screen.getByTestId("hand-mark-pad");
    for (let i = 0; i < 6; i++) drawStroke(surface, 40 + i * 22);
    expect(screen.getByText("that's enough ink.")).toBeTruthy();

    const user = userEvent.setup();
    await user.click(keepButton());
    const six = onSave.mock.calls[0][0] as HandMarkDraft;

    drawStroke(surface, 180);
    await user.click(keepButton());
    const seven = onSave.mock.calls[1][0] as HandMarkDraft;
    // The seventh attempt added nothing: the saved mark is unchanged.
    expect(seven.strokes).toEqual(six.strokes);
    expect(six.strokes.length).toBeGreaterThanOrEqual(6);
  });

  it("offers the inkwell and reloads ink on tap", async () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} />);
    const inkwell = screen.getByRole("button", { name: "dip the nib" });
    await userEvent.setup().click(inkwell);
    drawStroke(screen.getByTestId("hand-mark-pad"), 90);
    expect(keepButton().disabled).toBe(false);
  });

  it("calls onCancel from the cancel button", async () => {
    const onCancel = vi.fn();
    render(<HandMarkPad onSave={() => {}} onCancel={onCancel} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("ghosts an existing mark under the new attempt", () => {
    const built = buildHandMark([
      [
        { x: 20, y: 40, t: 0 },
        { x: 180, y: 30, t: 400 },
      ],
    ]);
    const initial = { id: "old", createdAt: "", ...built };
    const { container } = render(<HandMarkPad onSave={() => {}} onCancel={() => {}} initial={initial} penName="moth light" />);
    expect(container.querySelectorAll("path.text-ink-faint").length).toBeGreaterThan(0);
    const ghost = container.querySelector("path.text-ink-faint");
    expect(ghost?.getAttribute("d")).toContain("Q");
    expect(ghost?.getAttribute("d")).not.toContain("L");
  });

  it("renders and draws without a SoundProvider", () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} />);
    drawStroke(screen.getByTestId("hand-mark-pad"), 90);
    expect(keepButton().disabled).toBe(false);
  });

  it("drives the brush voice from the drawing and lifts quietly, with no nib scratch", () => {
    const fake = makeFakeSound();
    render(
      <FakeSoundProvider api={fake.api}>
        <HandMarkPad onSave={() => {}} onCancel={() => {}} />
      </FakeSoundProvider>,
    );
    const surface = screen.getByTestId("hand-mark-pad");
    const t0 = performance.now();
    dispatchPointer(surface, "pointerdown", 60, 90, t0);
    dispatchPointer(surface, "pointermove", 300, 124, t0 + 100);
    dispatchPointer(surface, "pointermove", 540, 94, t0 + 200);

    expect(fake.voices).toHaveLength(1);
    expect(fake.voices[0].name).toBe("hand.brush");
    const updates = fake.voices[0].updates;
    expect(updates.length).toBeGreaterThanOrEqual(3);
    expect(updates.some((u) => (u.speed ?? 0) > 100)).toBe(true);
    for (const u of updates) {
      expect(Number.isFinite(u.speed ?? 0)).toBe(true);
      expect(u.load).toBeGreaterThanOrEqual(0.02);
      expect(u.load).toBeLessThanOrEqual(1);
    }
    const loads = updates.map((u) => u.load ?? 1);
    expect(loads[loads.length - 1]).toBeLessThan(loads[0]);

    dispatchPointer(surface, "pointerup", 540, 94, t0 + 250);
    expect(fake.voices[0].stopped).toBe(true);
    expect(fake.names()).toEqual(["hand.lift"]);
  });

  it("stops the brush voice on cancel without a lift sound", () => {
    const fake = makeFakeSound();
    render(
      <FakeSoundProvider api={fake.api}>
        <HandMarkPad onSave={() => {}} onCancel={() => {}} />
      </FakeSoundProvider>,
    );
    const surface = screen.getByTestId("hand-mark-pad");
    const t0 = performance.now();
    dispatchPointer(surface, "pointerdown", 60, 90, t0, 9);
    dispatchPointer(surface, "pointermove", 300, 120, t0 + 100, 9);
    dispatchPointer(surface, "pointercancel", 300, 120, t0 + 120, 9);
    expect(fake.voices).toHaveLength(1);
    expect(fake.voices[0].stopped).toBe(true);
    expect(fake.names()).not.toContain("hand.lift");
    expect(fake.names()).not.toContain("type.letter");
  });

  it("blips hand.dip on the inkwell and blooms hand.pool while held still", async () => {
    const fake = makeFakeSound();
    render(
      <FakeSoundProvider api={fake.api}>
        <HandMarkPad onSave={() => {}} onCancel={() => {}} />
      </FakeSoundProvider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "dip the nib" }));
    expect(fake.names()).toEqual(["hand.dip"]);

    vi.useFakeTimers();
    try {
      const surface = screen.getByTestId("hand-mark-pad");
      const t0 = performance.now();
      dispatchPointer(surface, "pointerdown", 300, 100, t0, 4);
      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(fake.count("hand.pool")).toBe(1);
      /* Still held: the bloom sounds once per stillness, not repeatedly. */
      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(fake.count("hand.pool")).toBe(1);
      expect(fake.voices[0]?.updates.some((u) => u.speed === 0)).toBe(true);
      dispatchPointer(surface, "pointerup", 300, 100, performance.now(), 4);
      expect(fake.voices[0]?.stopped).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is focusable with a hairline border and says why use is unavailable from the start (a11y#3, a11y#23)", () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} />);
    const surface = screen.getByTestId("hand-mark-pad");
    expect(surface.tabIndex).toBe(0);
    expect(surface.className).toContain("border-rule");
    expect(screen.getByText("draw something to use this mark.")).toBeTruthy();
  });

  it("draws with the keyboard: arrows move the nib, Space lays ink, Enter lifts (a11y#3)", async () => {
    const onSave = vi.fn();
    render(<HandMarkPad onSave={onSave} onCancel={() => {}} />);
    const surface = screen.getByTestId("hand-mark-pad");
    surface.focus();
    await userEvent.setup().keyboard(" ");
    for (let i = 0; i < 8; i++) {
      fireEvent.keyDown(surface, { key: "ArrowRight" });
    }
    for (let i = 0; i < 3; i++) {
      fireEvent.keyDown(surface, { key: "ArrowDown", shiftKey: true });
    }
    fireEvent.keyDown(surface, { key: "Enter" });
    expect(keepButton().disabled).toBe(false);
    await userEvent.setup().click(keepButton());
    expect(onSave).toHaveBeenCalledTimes(1);
    const mark = onSave.mock.calls[0][0] as HandMarkDraft;
    expect(mark.strokes.length).toBeGreaterThan(0);
  });

  it("space toggles ink off as well as on", () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} />);
    const surface = screen.getByTestId("hand-mark-pad");
    surface.focus();
    fireEvent.keyDown(surface, { key: " " });
    for (let i = 0; i < 8; i++) fireEvent.keyDown(surface, { key: "ArrowRight" });
    for (let i = 0; i < 3; i++) fireEvent.keyDown(surface, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(surface, { key: " " });
    expect(keepButton().disabled).toBe(false);
    // A second space starts a new stroke rather than drawing through.
    fireEvent.keyDown(surface, { key: " " });
    for (let i = 0; i < 3; i++) fireEvent.keyDown(surface, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(surface, { key: "Enter" });
    expect(keepButton().disabled).toBe(false);
  });

  it("makes a mark from typed initials in the fixed hand (a11y#3)", async () => {
    const onSave = vi.fn();
    render(<HandMarkPad onSave={onSave} onCancel={() => {}} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("type your initials"), "mj");
    await user.click(screen.getByRole("button", { name: "make a mark" }));
    expect(keepButton().disabled).toBe(false);
    await user.click(keepButton());
    expect(onSave).toHaveBeenCalledTimes(1);
    const mark = onSave.mock.calls[0][0] as HandMarkDraft;
    expect(mark.strokes.length).toBeGreaterThan(0);
    expect(mark.strokes.length).toBeLessThanOrEqual(6);
  });

  it("previews typed initials without a second step (UXME-27)", async () => {
    const onSave = vi.fn();
    render(<HandMarkPad onSave={onSave} onCancel={() => {}} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("type your initials"), "mj");
    expect(keepButton().disabled).toBe(false);
  });

  it("names the empty pad and labels the inkwell (UXME-24/28)", () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} />);
    expect(screen.getByText("draw here")).toBeTruthy();
    expect(screen.getByText("inkwell")).toBeTruthy();
  });

  it("asks for letters when initials make no mark, and sounds error (sound#11)", async () => {
    const fake = makeFakeSound();
    render(
      <FakeSoundProvider api={fake.api}>
        <HandMarkPad onSave={() => {}} onCancel={() => {}} />
      </FakeSoundProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "make a mark" }));
    expect(screen.getByText("type one to three letters.")).toBeTruthy();
    expect(fake.names()).toEqual(["error"]);
    expect(keepButton().disabled).toBe(true);
  });

  it("makes a keepable mark from three many-part letters (hhh)", async () => {
    const onSave = vi.fn();
    render(<HandMarkPad onSave={onSave} onCancel={() => {}} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("type your initials"), "hhh");
    await user.click(screen.getByRole("button", { name: "make a mark" }));
    expect(screen.queryByText("keep initials to three letters.")).toBeNull();
    expect(keepButton().disabled).toBe(false);
    await user.click(keepButton());
    expect(onSave).toHaveBeenCalledTimes(1);
    const mark = onSave.mock.calls[0][0] as HandMarkDraft;
    expect(mark.strokes.length).toBeGreaterThan(0);
    expect(mark.strokes.length).toBeLessThanOrEqual(6);
  });

  it("previews the mark at colophon size while drawing", () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} penName="moth light" />);
    expect(screen.queryByRole("img", { name: "moth light's hand mark" })).toBeNull();
    drawStroke(screen.getByTestId("hand-mark-pad"), 90);
    expect(screen.getByRole("img", { name: "moth light's hand mark" })).toBeTruthy();
  });
});
