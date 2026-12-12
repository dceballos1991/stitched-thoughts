import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HandMarkPad, type HandMarkDraft } from "./hand-mark-pad";
import { buildHandMark } from "./stroke";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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
  return screen.getByRole("button", { name: "keep" }) as HTMLButtonElement;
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
    expect(screen.queryByText("that's enough ink")).toBeNull();
  });

  it("stops taking ink after six strokes and says so quietly", async () => {
    const onSave = vi.fn();
    render(<HandMarkPad onSave={onSave} onCancel={() => {}} />);
    const surface = screen.getByTestId("hand-mark-pad");
    for (let i = 0; i < 6; i++) drawStroke(surface, 40 + i * 22);
    expect(screen.getByText("that's enough ink")).toBeTruthy();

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

  it("previews the mark at colophon size while drawing", () => {
    render(<HandMarkPad onSave={() => {}} onCancel={() => {}} penName="moth light" />);
    expect(screen.queryByRole("img", { name: "moth light's hand mark" })).toBeNull();
    drawStroke(screen.getByTestId("hand-mark-pad"), 90);
    expect(screen.getByRole("img", { name: "moth light's hand mark" })).toBeTruthy();
  });
});
