import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { ForkChooser } from "./fork-chooser";
import type { ForkTab } from "./model";

const TABS: ForkTab[] = [
  { endStitchId: "e8", lead: "In spring i wove the...", length: 8, knotted: true },
  { endStitchId: "e5a", lead: "Winter closed the shed...", length: 5, knotted: false },
  { endStitchId: "e5b", lead: "By thaw the splices...", length: 5, knotted: false },
];

afterEach(() => cleanup());

describe("ForkChooser", () => {
  it("shows one tab per ending with its lead, count and knot state, and no coloured bars", () => {
    const { container } = render(<ForkChooser tabs={TABS} activeEndId="e8" onPick={() => undefined} />);
    expect(screen.getByText("this thread splits here. choose a strand.")).toBeTruthy();
    const tabs = screen.getAllByRole("button");
    expect(tabs).toHaveLength(3);
    expect(screen.getByText("In spring i wove the...")).toBeTruthy();
    expect(screen.getByText("8 stitches.")).toBeTruthy();
    expect(screen.getByText("knotted.")).toBeTruthy();
    expect(screen.getAllByText("5 stitches.")).toHaveLength(2);
    const first = screen.getByText("In spring i wove the...").closest("[data-fork-tab]");
    expect(first?.getAttribute("data-selected")).toBe("true");
    // The read strand still lifts: raised sheet, full-ink words.
    expect(first?.getAttribute("class")).toContain("bg-paper-raised");
    expect(first?.getAttribute("class")).toContain("shadow-sheet");
    const second = screen.getByText("Winter closed the shed...").closest("[data-fork-tab]");
    expect(second?.getAttribute("data-selected")).toBeNull();
    // No thread-colour bars or samples stand on the cards any more.
    expect(container.querySelector("[data-fork-sample]")).toBeNull();
    expect(container.querySelector(".bg-thread")).toBeNull();
    expect(container.querySelector("[data-thread]")).toBeNull();
  });

  it("picking another ending calls onPick once and sounds the wrapper toggle press (W2)", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const sound = makeFakeSound();
    render(
      <FakeSoundProvider api={sound.api}>
        <ForkChooser tabs={TABS} activeEndId="e8" onPick={onPick} />
      </FakeSoundProvider>,
    );
    await user.click(screen.getByRole("button", { name: /strand ending By thaw/ }));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith("e5b");
    expect(sound.names()).toEqual(["toggle.on"]);
  });

  it("pressing the current strand does not pick again", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<ForkChooser tabs={TABS} activeEndId="e8" onPick={onPick} />);
    await user.click(screen.getByRole("button", { name: /strand ending In spring/ }));
    expect(onPick).not.toHaveBeenCalled();
  });

  it("renders nothing for a single strand", () => {
    const { container } = render(<ForkChooser tabs={[TABS[0] as ForkTab]} activeEndId="e8" onPick={() => undefined} />);
    expect(container.querySelector("[data-fork-chooser]")).toBeNull();
  });
});
