import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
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
  let state: ClientState = {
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
  const listeners = new Set<() => void>();
  const client: StitchedClient = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    getServerSnapshot: () => state,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    signOutEverywhere: vi.fn(async () => {}),
    requestMagicLink: vi.fn(async () => {}),
    claimPenName: vi.fn(async () => {}),
    checkPenNameAvailability: vi.fn(async () => ({ available: false })),
    fetchFeedPage: vi.fn(async () => ({ cards: [], nextCursor: null })),
    fetchThread: vi.fn(async () => null),
    fetchProfilePage: vi.fn(async () => ({ profile: null, nextCursor: null })),
    fetchNotificationsPage: vi.fn(async () => ({ notifications: [], nextCursor: null })),
    getInviteCandidates: vi.fn(async () => []),
    fetchSeed: vi.fn(async () => ({ word: "", gloss: null })),
    fetchSentInvites: vi.fn(async () => []),
    openThread: vi.fn(async () => {
      throw new Error("not used");
    }),
    addStitch: vi.fn(async () => {
      throw new Error("not used");
    }),
    knot: vi.fn(async () => {}),
    invite: vi.fn(async () => {}),
    toggleKeep: vi.fn(async () => {}),
    toggleFollow: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
    setHandMark: vi.fn(async (mark: Omit<HandMark, "id" | "createdAt"> | null) => {
      state = {
        ...state,
        me: state.me ? { ...state.me, handMark: mark ? { id: "mark-new", createdAt: "2026-12-11T12:00:00Z", ...mark } : null } : null,
      };
      listeners.forEach((listener) => listener());
    }),
    search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({ threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 })),
  };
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
      screen.getByText(
        "draw your name, initials, or a small mark. hold still to let the ink pool. or focus the pad and use the arrow keys to move the nib — space lays ink, enter lifts the stroke. or type your initials below and have a mark made for you.",
      ),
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
