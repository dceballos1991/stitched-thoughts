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
  it("shows one quiet line and one quiet first-line chip on a blank page", async () => {
    renderGarden();
    expect(screen.getByText("just write. no pressure.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("never posted");
    expect(document.body.textContent).not.toContain("stays here");
    expect(screen.queryByText(/line breaks plant stems/)).toBeNull();
    const chip = await screen.findByRole("button", { name: "a first line." });
    await userEvent.click(chip);
    const area = await readyTextarea();
    expect(area.getAttribute("placeholder")).toBe("begin anywhere.");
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
    const band = screen.getByTestId("garden-ground");
    expect(band).toBeTruthy();
    // the writing surface is the page itself: no sheet chrome anywhere.
    // The band has no background of its own (garden-v2): transparent,
    // with a soft mask fading its top edge so there is no visible box
    // or harsh cut where the band meets the text above it.
    // garden-tall: the mask now rides the tall canvas itself (384px,
    // rising behind the text); the band box stays h-32 for layout.
    expect(band.className).not.toContain("border-t");
    expect(band.className).not.toContain("bg-texture-paper");
    expect(band.className).not.toContain("garden-ground-fade");
    const bandCanvas = band.querySelector("canvas");
    expect(bandCanvas?.className).toContain("garden-ground-fade");
    expect(bandCanvas?.className).toContain("h-96");
    const sheet = document.querySelector("canvas")?.parentElement;
    expect(sheet?.className).not.toContain("border");
    expect(sheet?.className).not.toContain("bg-paper-raised");
    expect(sheet?.className).not.toContain("shadow-sheet");
    const clock = screen.getByLabelText(/words?$/);
    // digits and labels share one baseline row at one quiet size, tabular
    expect(clock.className).toContain("items-baseline");
    expect(clock.className).toContain("tabular-nums");
    expect(clock.className).toContain("text-micro");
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
