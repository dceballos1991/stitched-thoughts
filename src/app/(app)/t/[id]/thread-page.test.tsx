import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ThreadPage } from "./thread-page";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const NOW = "2026-12-11T12:00:00.000Z";

const thread: Thread = {
  id: "t-1",
  form: "fragment",
  title: "A ready thread",
  seed: null,
  createdAt: NOW,
  knottedAt: null,
  stitches: [
    {
      id: "s1",
      threadId: "t-1",
      hand: "hand-1",
      signature: "anonymous",
      penName: null,
      isMine: false,
      text: "Words that are here.",
      createdAt: NOW,
    },
  ],
};

const me: Me = {
  id: "me-1",
  penName: "wren",
  keptDates: [],
  wordsUsedToday: 0,
  lastSignature: null,
  following: [],
  keeps: [],
  blockedHands: [],
};

function makeState(partial: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me,
    threads: [thread],
    notifications: [],
    seed: "tide",
    now: NOW,
    ...partial,
  };
}

function renderPage(state: ClientState, id: string) {
  const client: StitchedClient = {
    subscribe: () => () => {},
    getSnapshot: () => state,
    getServerSnapshot: () => state,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    openThread: vi.fn(),
    addStitch: vi.fn(),
    knot: vi.fn(async () => {}),
    invite: vi.fn(async () => {}),
    toggleKeep: vi.fn(async () => {}),
    toggleFollow: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
    setHandMark: vi.fn(async () => {}),
  };
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <ThreadPage id={id} />
      </Toaster>
    </StitchedProvider>,
  );
}

afterEach(() => {
  cleanup();
  window.history.pushState(null, "", "/");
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
});

describe("ThreadPage readiness", () => {
  it("renders nothing before ready instead of 404ing a missing thread", () => {
    const { container } = renderPage(makeState({ ready: false, threads: [] }), "created-this-session");
    expect(container.textContent).toBe("");
    expect(screen.queryByText(/isn't here/)).toBeNull();
  });

  it("404s once ready when the thread is truly absent", () => {
    expect(() => renderPage(makeState({ threads: [] }), "nope")).toThrow("NEXT_NOT_FOUND");
  });

  it("renders the thread once ready", () => {
    renderPage(makeState(), "t-1");
    expect(screen.getByRole("heading", { name: "A ready thread" })).toBeTruthy();
  });

  it("focuses the composer when landing on the add hash, ready to write", () => {
    window.history.pushState(null, "", "/t/t-1#" + "add");
    renderPage(makeState(), "t-1");
    const composer = screen.getByLabelText("add a stitch");
    expect(document.activeElement).toBe(composer);
  });

  it("does not focus the composer without the add hash", () => {
    renderPage(makeState(), "t-1");
    const composer = screen.getByLabelText("add a stitch");
    expect(document.activeElement).not.toBe(composer);
  });
});
