import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { Toaster } from "@/ui";
import { Garden } from "./garden";

vi.mock("@number-flow/react", async () => {
  const React = await import("react");
  return {
    default: ({
      value,
      animated,
      format,
    }: {
      value: number;
      animated?: boolean;
      format?: { minimumIntegerDigits?: number };
    }) => {
      const digits = format?.minimumIntegerDigits ?? 0;
      const label = digits > 0 ? String(value).padStart(digits, "0") : String(value);
      return React.createElement(
        "span",
        { "data-testid": "number-flow", "data-animated": String(animated ?? true) },
        label,
      );
    },
  };
});

const reducedMotionState = { matches: false };

beforeAll(() => {
  vi.stubGlobal(
    "matchMedia",
    (query: string) => ({
      matches: query.includes("reduce") ? reducedMotionState.matches : false,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }),
  );
});

beforeEach(() => {
  localStorage.clear();
  reducedMotionState.matches = false;
});

afterEach(() => {
  cleanup();
});

function renderGarden() {
  const sound = makeFakeSound();
  const result = render(
    <FakeSoundProvider api={sound.api}>
      <Toaster>
        <Garden />
      </Toaster>
    </FakeSoundProvider>,
  );
  return { sound, ...result };
}

async function readyTextarea(): Promise<HTMLTextAreaElement> {
  const area = screen.getByLabelText("write in the garden") as HTMLTextAreaElement;
  await waitFor(() => expect(area.readOnly).toBe(false));
  return area;
}

describe("word garden", () => {
  it("shows the trimmed intro and one quiet first-line chip on a blank sheet", async () => {
    renderGarden();
    expect(screen.getByText("write anything, and watch the margins grow.")).toBeTruthy();
    expect(screen.getByText("never posted. kept only in this browser.")).toBeTruthy();
    expect(screen.queryByText(/line breaks plant stems/)).toBeNull();
    const chip = await screen.findByRole("button", { name: "a first line." });
    await userEvent.click(chip);
    const area = await readyTextarea();
    await waitFor(() => expect(area.value).toContain("the light came back slowly"));
  }, 15000);

  it("starts the timer on the first keystrokes and rolls the word count", async () => {
    renderGarden();
    const area = await readyTextarea();
    const clock = () => screen.getByLabelText(/words?$/);
    expect(clock().getAttribute("aria-label")).toBe("0:00, 0 words");
    await userEvent.type(area, "morning light over the river ");
    await waitFor(() => expect(clock().getAttribute("aria-label")).toContain("5 words"));
    // the session timer has started counting from the first keystroke
    await waitFor(() => expect(clock().getAttribute("aria-label")).not.toContain("0:00"), {
      timeout: 3000,
    });
  }, 15000);

  it("still rolls the digits visually in normal motion", async () => {
    renderGarden();
    await readyTextarea();
    const flows = await screen.findAllByTestId("number-flow");
    expect(flows.length).toBeGreaterThanOrEqual(3);
    for (const flow of flows) {
      expect(flow.getAttribute("data-animated")).toBe("true");
    }
    expect(screen.getByRole("button", { name: "save as image" })).toBeTruthy();
  }, 15000);

  it("carries the phone ground band and one baseline-aligned clock row", async () => {
    renderGarden();
    await readyTextarea();
    expect(screen.getByTestId("garden-ground")).toBeTruthy();
    const clock = screen.getByLabelText(/words?$/);
    // digits and labels share one baseline row at one size, tabular
    expect(clock.className).toContain("items-baseline");
    expect(clock.className).toContain("tabular-nums");
    expect(clock.className).toContain("text-meta");
  }, 15000);

  it("does not roll digits under reduced motion", async () => {
    reducedMotionState.matches = true;
    renderGarden();
    await readyTextarea();
    const flows = await screen.findAllByTestId("number-flow");
    expect(flows.length).toBeGreaterThanOrEqual(3);
    for (const flow of flows) {
      expect(flow.getAttribute("data-animated")).toBe("false");
    }
  }, 15000);
});
