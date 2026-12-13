import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState, HandMark } from "@/domain/types";
import { StitchedError } from "@/data/errors";
import { Toaster } from "@/ui";
import { buildHandMark } from "./stroke";
import { HandMarkDialog } from "./hand-mark-dialog";

afterEach(() => {
  cleanup();
});

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  }));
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

function existingMark(): HandMark {
  return {
    id: "mark-old",
    createdAt: "2026-12-01T12:00:00Z",
    ...buildHandMark([
      [
        { x: 20, y: 40, t: 0 },
        { x: 180, y: 30, t: 400 },
      ],
    ]),
  };
}

function makeClient(withMark: boolean) {
  // Plan 14b step 2: the shared fake harness (was hand-rolled with a
  // state-mutating setHandMark — the harness setHandMark does the
  // same mutation, wrapped here as a spy).
  const state: ClientState = {
    ready: true,
    me: {
      id: "me-1",
      penName: "moth light",
      keptDates: [],
      wordsUsedToday: 0,
      claimed: true,
      spoolByUnit: { word: 0, char: 0 },
      lastSignature: "named",
      handMark: withMark ? existingMark() : null,
      following: [],
      keeps: [],
      readLanguages: [],
      blockedHands: [],
    },
    threads: [],
    notifications: [],
    seed: "ferry",
    readLanguages: [],
    now: "2026-12-11T12:00:00",
  };
  const client = makeFakeStitchedClient(state);
  const baseSetHandMark = client.setHandMark;
  client.setHandMark = vi.fn(
    async (mark: Parameters<typeof baseSetHandMark>[0]) => {
      await baseSetHandMark(mark);
    },
  );
  client.getMyStats = vi.fn(async () => ({
    threadsStitched: 0,
    keptCount: 0,
    anonymousStitches: 0,
    namedStitches: 0,
  }));
  return client;
}

function renderDialog(client: StitchedClient, onOpenChange: (open: boolean) => void) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <HandMarkDialog open onOpenChange={onOpenChange} />
      </Toaster>
    </StitchedProvider>,
  );
}

function drawOnPad() {
  const surface = screen.getByTestId("hand-mark-pad");
  fireEvent.pointerDown(surface, { pointerId: 5, pointerType: "mouse", clientX: 60, clientY: 90 });
  fireEvent.pointerMove(surface, { pointerId: 5, pointerType: "mouse", clientX: 300, clientY: 130 });
  fireEvent.pointerMove(surface, { pointerId: 5, pointerType: "mouse", clientX: 540, clientY: 94 });
  fireEvent.pointerUp(surface, { pointerId: 5, pointerType: "mouse", clientX: 540, clientY: 94 });
}

describe("HandMarkDialog", () => {
  it("shows the title and the drawing copy", async () => {
    renderDialog(makeClient(false), () => {});
    expect(await screen.findByText("your hand mark")).toBeTruthy();
    expect(
      screen.getByText(/draw your name, initials, or a small mark\. hold still to let the ink pool\./),
    ).toBeTruthy();
    /* UXME-24: the keyboard sentence is present for fine pointers
       (CSS hides it on coarse pointers; jsdom keeps the text). */
    expect(
      screen.getByText(/focus the pad and use the arrow keys to move the nib/),
    ).toBeTruthy();
  });

  it("saves a drawn mark, toasts, and closes", async () => {
    const client = makeClient(false);
    const onOpenChange = vi.fn();
    renderDialog(client, onOpenChange);
    await screen.findByText("your hand mark");
    drawOnPad();

    await userEvent.setup().click(screen.getByRole("button", { name: "use this mark", hidden: true }));
    await waitFor(() => expect(client.setHandMark).toHaveBeenCalledTimes(1));
    const saved = (client.setHandMark as ReturnType<typeof vi.fn>).mock.calls[0][0] as { width: number; strokes: number[][] };
    expect(saved.width).toBe(200);
    expect(saved.strokes.length).toBeGreaterThan(0);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(await screen.findByText("hand mark saved.")).toBeTruthy();
  });

  it("maps a save failure to quiet copy and stays open", async () => {
    const client = makeClient(false);
    client.setHandMark = vi.fn(async () => {
      throw new StitchedError("not-allowed", "raw backend prose");
    });
    const onOpenChange = vi.fn();
    renderDialog(client, onOpenChange);
    await screen.findByText("your hand mark");
    drawOnPad();

    await userEvent.setup().click(screen.getByRole("button", { name: "use this mark", hidden: true }));
    expect(await screen.findByText("you cannot change your hand mark right now.")).toBeTruthy();
    expect(screen.queryByText("raw backend prose")).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("says why a refused mark was refused, without raw backend prose", async () => {
    const client = makeClient(false);
    client.setHandMark = vi.fn(async () => {
      throw new StitchedError("invalid-hand-mark", "hand mark is too large");
    });
    renderDialog(client, () => {});
    await screen.findByText("your hand mark");
    drawOnPad();

    await userEvent.setup().click(screen.getByRole("button", { name: "use this mark", hidden: true }));
    expect(
      await screen.findByText("that mark is too detailed to keep. draw it more simply, with fewer fine lines."),
    ).toBeTruthy();
    expect(screen.queryByText("hand mark is too large")).toBeNull();
  });

  it("names the likely shape of the problem when only the code arrives", async () => {
    const client = makeClient(false);
    client.setHandMark = vi.fn(async () => {
      throw new StitchedError("invalid-hand-mark");
    });
    renderDialog(client, () => {});
    await screen.findByText("your hand mark");
    drawOnPad();

    await userEvent.setup().click(screen.getByRole("button", { name: "use this mark", hidden: true }));
    expect(
      await screen.findByText("that hand mark could not be kept. draw it larger, with fewer, simpler strokes."),
    ).toBeTruthy();
  });

  it("offers removal only when a mark exists, and removes it", async () => {
    const client = makeClient(true);
    const onOpenChange = vi.fn();
    renderDialog(client, onOpenChange);
    await screen.findByText("your hand mark");

    const remove = await screen.findByRole("button", { name: "remove hand mark", hidden: true });
    await userEvent.setup().click(remove);
    await waitFor(() => expect(client.setHandMark).toHaveBeenCalledWith(null));
    expect(await screen.findByText("your hand mark is removed.")).toBeTruthy();
  });

  it("hides removal when no mark is on file", async () => {
    renderDialog(makeClient(false), () => {});
    await screen.findByText("your hand mark");
    expect(screen.queryByRole("button", { name: "remove hand mark", hidden: true })).toBeNull();
  });
});
