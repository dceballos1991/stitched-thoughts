import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function storedPlant(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "p0",
    kind: "grass",
    side: "left",
    line: 0,
    frac: 0.5,
    fracX: 0.4,
    tier: 1,
    seed: 42,
    accent: false,
    openedAt: null,
    bornAt: 0,
    ...overrides,
  };
}

function seedStoredGarden(text: string, plants: Record<string, unknown>[]): void {
  localStorage.setItem("st-garden", JSON.stringify({ text, plants }));
}

function storedGarden(): { text: string; plants: Array<{ id: string }> } {
  const raw = localStorage.getItem("st-garden");
  if (raw === null) {
    return { text: "", plants: [] };
  }
  return JSON.parse(raw) as { text: string; plants: Array<{ id: string }> };
}

function storedPlants(): Array<{ id: string; word?: string; occurrence?: number }> {
  return storedGarden().plants;
}

function storedIds(): string[] {
  return storedGarden().plants.map((plant) => plant.id);
}

function storedText(): string {
  return storedGarden().text;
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

  it("withers the second plant of a repeated word when one copy is deleted", async () => {
    seedStoredGarden("willow willow ", [
      storedPlant({ id: "w0", word: "willow", occurrence: 0 }),
      storedPlant({ id: "w1", word: "willow", occurrence: 1 }),
    ]);
    renderGarden();
    const area = await readyTextarea();
    expect(area.value).toBe("willow willow ");
    fireEvent.input(area, { target: { value: "willow " } });
    // the withering plant leaves storage at once; the survivor stays
    await waitFor(
      () => {
        expect(storedIds()).toEqual(["w0"]);
        expect(storedText()).toBe("willow ");
      },
      { timeout: 5000 },
    );
  }, 15000);

  it("withers every word plant on clear-all and keeps only the starters", async () => {
    seedStoredGarden("thunderstorm ", [
      storedPlant({ id: "starter-grass", kind: "grass", side: "ground", word: "quietly" }),
      storedPlant({ id: "t0", kind: "seedhead", word: "thunderstorm", occurrence: 0 }),
    ]);
    renderGarden();
    const area = await readyTextarea();
    await userEvent.clear(area);
    await waitFor(
      () => {
        expect(storedIds()).toEqual(["starter-grass"]);
        expect(storedText()).toBe("");
      },
      { timeout: 5000 },
    );
  }, 15000);

  it("clears wordless plants too when every word is selected and deleted", async () => {
    seedStoredGarden("thunderstorm\n\n", [
      storedPlant({ id: "starter-grass", kind: "grass", side: "ground", word: "quietly" }),
      storedPlant({ id: "t0", kind: "seedhead", word: "thunderstorm", occurrence: 0 }),
      storedPlant({ id: "nl", kind: "grass" }),
    ]);
    renderGarden();
    const area = await readyTextarea();
    fireEvent.input(area, { target: { value: "" } });
    await waitFor(() => expect(storedIds()).toEqual(["starter-grass"]), { timeout: 5000 });
  }, 15000);

  it("keeps every plant one copy of a word seeds while that copy stays", async () => {
    renderGarden();
    const area = await readyTextarea();
    // "thunderstorm." seeds a punctuation plant, then the word plant
    // on space: all belong to the one copy of the word; none withers.
    for (const value of ["thunderstorm", "thunderstorm.", "thunderstorm. "]) {
      fireEvent.input(area, { target: { value, selectionStart: value.length } });
    }
    await waitFor(
      () => {
        const roofs = storedPlants().filter((p) => p.word?.startsWith("thunderstorm"));
        expect(roofs.length).toBeGreaterThan(0);
        expect(roofs.every((p) => p.occurrence === 0)).toBe(true);
      },
      { timeout: 5000 },
    );
  }, 15000);

  it("plants a word ended by WebKit's trailing no-break space", async () => {
    renderGarden();
    const area = await readyTextarea();
    // Safari and every iOS browser type a space at the end of the
    // text as U+00A0 until the next letter lands.
    for (const value of ["thunderstorm", "thunderstorm\u00a0"]) {
      fireEvent.input(area, { target: { value, selectionStart: value.length } });
    }
    await waitFor(
      () => expect(storedPlants().some((p) => p.word === "thunderstorm")).toBe(true),
      { timeout: 5000 },
    );
  }, 15000);

  it("prunes stored plants the restored text no longer holds on reload", async () => {
    seedStoredGarden("willow ", [
      storedPlant({ id: "w0", word: "willow", occurrence: 0 }),
      storedPlant({ id: "w1", word: "willow", occurrence: 1 }),
      storedPlant({ id: "r0", word: "river", occurrence: 0 }),
    ]);
    renderGarden();
    await readyTextarea();
    await waitFor(() => expect(storedIds()).toEqual(["w0"]), { timeout: 5000 });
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
