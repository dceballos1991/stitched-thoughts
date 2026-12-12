import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState, Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { KeptDays } from "./kept-days";
import { MePage } from "./profile";

vi.mock("@/features/reading", () => ({
  ThreadView: (props: { thread: Thread }) => <div data-testid="thread-card">{props.thread.id}</div>,
  Feed: () => null,
}));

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
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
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

function makeClient(initial: ClientState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const toggleFollow = vi.fn(async (penName: string) => {
    if (state.me !== null) {
      state = {
        ...state,
        me: { ...state.me, following: state.me.following.filter((name) => name !== penName) },
      };
      notify();
    }
  });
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
    openThread: vi.fn(async () => {
      throw new Error("not used");
    }),
    addStitch: vi.fn(async () => {
      throw new Error("not used");
    }),
    knot: vi.fn(async () => {}),
    invite: vi.fn(async () => {}),
    toggleKeep: vi.fn(async () => {}),
    toggleFollow,
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
    setHandMark: vi.fn(async () => {}),
  };
  return { client, toggleFollow };
}

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "late_ferry",
    keptDates: [],
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    blockedHands: [],
    ...overrides,
  };
}

function makeThread(id: string, mine: boolean): Thread {
  return {
    id,
    form: "story",
    title: `Thread ${id}`,
    seed: null,
    createdAt: "2026-12-10T09:00:00",
    knottedAt: null,
    stitches: [
      {
        id: `${id}-s1`,
        threadId: id,
        hand: mine ? "mine" : "other",
        signature: "named",
        penName: mine ? "late_ferry" : "moth",
        isMine: mine,
        text: "The ferry was late again.",
        createdAt: "2026-12-10T09:00:00",
      },
    ],
  };
}

function dec(days: number[]): string[] {
  return days.map((day) => `2026-12-${String(day).padStart(2, "0")}`);
}

describe("KeptDays calendar", () => {
  const month = [
    { date: "2026-12-01", state: "kept" as const },
    { date: "2026-12-02", state: "frozen" as const },
    { date: "2026-12-03", state: "missed" as const },
    { date: "2026-12-04", state: "future" as const },
    { date: "2026-12-05", state: "kept" as const },
  ];

  function mark(container: HTMLElement, date: string): HTMLElement {
    const found = container.querySelector(`[data-date="${date}"]`);
    if (found === null) {
      throw new Error(`no mark for ${date}`);
    }
    return found as HTMLElement;
  }

  it("draws each state as its own mark", () => {
    const { container } = render(<KeptDays month={month} today="2026-12-05" />);

    const kept = mark(container, "2026-12-01");
    expect(kept.className).toContain("bg-ink");
    expect(kept.className).not.toContain("bg-seal");
    expect(kept.className).toContain("rounded-full");

    const frozen = mark(container, "2026-12-02");
    expect(frozen.className).toContain("border-ink-soft");
    expect(frozen.className).not.toContain("bg-ink");

    const missed = mark(container, "2026-12-03");
    expect(missed.className).toContain("h-px");
    expect(missed.className).toContain("bg-ink-soft");
    expect(missed.className).not.toContain("rounded-full");

    const future = mark(container, "2026-12-04");
    expect(future.className).toContain("bg-ink-ghost");
    expect(future.className).toContain("rounded-full");
    expect(future.className).not.toContain("bg-seal");
    expect(future.className).not.toContain("border");
  });

  it("gives the grid a text equivalent for every day", () => {
    render(<KeptDays month={month} today="2026-12-05" />);
    expect(screen.getByText("December 1, kept")).toBeTruthy();
    expect(screen.getByText("December 2, frozen")).toBeTruthy();
    expect(screen.getByText("December 3, missed")).toBeTruthy();
    expect(screen.getByText("December 4, future")).toBeTruthy();
    expect(screen.getByText("December 5, kept")).toBeTruthy();
  });

  it("marks a kept today with the seal", () => {
    const { container } = render(<KeptDays month={month} today="2026-12-05" />);
    expect(mark(container, "2026-12-05").className).toContain("bg-seal");
    expect(mark(container, "2026-12-01").className).not.toContain("bg-seal");
  });

  it("heads the grid with weekday initials", () => {
    render(<KeptDays month={month} today="2026-12-05" />);
    expect(screen.getByText("W")).toBeTruthy();
    expect(screen.getByText("F")).toBeTruthy();
  });
});

describe("MePage", () => {
  function baseState(overrides: Partial<ClientState> = {}): ClientState {
    return {
      ready: true,
      me: makeMe({
        keptDates: dec([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
        following: ["moth"],
        keeps: ["t2"],
      }),
      threads: [makeThread("t1", true), makeThread("t2", false), makeThread("t3", false)],
      notifications: [],
      seed: "ferry",
      now: "2026-12-11T12:00:00",
      ...overrides,
    };
  }

  it("shows the pen name and quiet kept-day counts", () => {
    const { client } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByRole("heading", { name: "late_ferry" })).toBeTruthy();
    expect(screen.getByText("10 days in a row · 10 kept days")).toBeTruthy();
    expect(screen.getByText("2 freezes left this month")).toBeTruthy();
  });

  it("seals today when today is kept", () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: dec([9, 10, 11]), following: [], keeps: [] }) }),
    );
    const { container } = render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    const today = container.querySelector('[data-date="2026-12-11"]');
    expect(today?.className).toContain("bg-seal");
    expect(screen.getByText("3 days in a row · 3 kept days")).toBeTruthy();
  });

  it("lists your threads and kept threads as cards", () => {
    const { client } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    const yourThreads = screen.getByText("your threads").closest("section");
    const kept = screen.getByText("kept").closest("section");
    if (yourThreads === null || kept === null) {
      throw new Error("missing section");
    }
    expect(within(yourThreads).getByTestId("thread-card").textContent).toBe("t1");
    expect(within(kept).getByTestId("thread-card").textContent).toBe("t2");
    expect(screen.queryByText("t3")).toBeNull();
  });

  it("links a followed pen name to its profile and unfollows from the following list", async () => {
    const { client, toggleFollow } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByRole("link", { name: "moth" }).getAttribute("href")).toBe("/w/moth");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "following" }));
    expect(toggleFollow).toHaveBeenCalledWith("moth");
    expect(screen.queryByRole("link", { name: "moth" })).toBeNull();
  });

  it("prompts a signed-out visitor to sign in", async () => {
    const { client } = makeClient(baseState({ me: null }));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByRole("heading", { name: "Your page" })).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "sign in" }));
    expect(await screen.findByText("Choose a pen name")).toBeTruthy();
  });
});
