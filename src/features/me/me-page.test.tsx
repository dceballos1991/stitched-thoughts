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
    search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({ threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 })),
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
    readLanguages: [],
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
    tags: [],
    lang: "en",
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
    expect(future.className).toContain("size-1");
    expect(future.className).toContain("rounded-full");
    expect(future.className).not.toContain("bg-seal");
    expect(future.className).not.toContain("border");
  });

  it("gives the grid a text equivalent for every day", () => {
    render(<KeptDays month={month} today="2026-12-05" />);
    expect(screen.getByText("December 1, kept")).toBeTruthy();
    expect(screen.getByText("December 2, frozen")).toBeTruthy();
    expect(screen.getByText("December 3, not kept")).toBeTruthy();
    expect(screen.queryByText("December 4, future")).toBeNull();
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
      readLanguages: [],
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
    /* The legend retires once a day has been kept. */
    expect(screen.queryByText(/a dot is a kept day/)).toBeNull();
  });

  it("hides the run under two days and legends the grid until the first kept day", () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: [], following: [], keeps: [] }) }),
    );
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByText("0 kept days")).toBeTruthy();
    expect(screen.queryByText(/in a row/)).toBeNull();
    expect(
      screen.getByText(/a dot is a kept day\. a hollow ring is a freeze, a day quietly bridged\. a dash is a day not kept\./),
    ).toBeTruthy();
    /* Days before the account existed are never spoken as not kept. */
    expect(screen.getByText("December 2026: no kept days yet.")).toBeTruthy();
    expect(screen.queryByText(/December \d+, not kept/)).toBeNull();
  });

  it("shows a single kept day without naming a run", () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: dec([11]), following: [], keeps: [] }) }),
    );
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByText("1 kept day")).toBeTruthy();
    expect(screen.queryByText(/in a row/)).toBeNull();
    expect(screen.queryByText(/a dot is a kept day/)).toBeNull();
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
    const kept = screen.getByText("kept threads").closest("section");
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

  it("your hand: empty state invites a first mark, with a make button and no redraw or remove", async () => {
    const { client } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    const section = screen.getByText("your hand").closest("section");
    if (section === null) throw new Error("missing your hand section");
    expect(within(section).getByText("no hand mark yet. draw one if you like — it shows beside your named stitches.")).toBeTruthy();
    expect(within(section).queryByRole("img")).toBeNull();
    expect(within(section).queryByRole("button", { name: "redraw" })).toBeNull();
    expect(within(section).queryByRole("button", { name: "remove" })).toBeNull();
    const user = userEvent.setup();
    await user.click(within(section).getByRole("button", { name: "make your hand mark" }));
    expect(await screen.findByText("your hand mark")).toBeTruthy();
  });

  it("your hand: specimen with redraw and remove when a mark exists", async () => {
    const handMark = {
      id: "mine",
      width: 200,
      height: 70,
      strokes: [[10, 10, 60, 10, 60, 40, 10, 40]],
      createdAt: "2026-12-11T12:00:00",
    };
    const state = baseState({
      me: makeMe({
        keptDates: dec([1, 2, 3]),
        following: [],
        keeps: [],
        handMark,
      }),
    });
    const { client } = makeClient(state);
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    const section = screen.getByText("your hand").closest("section");
    if (section === null) throw new Error("missing your hand section");
    const img = within(section).getByRole("img", { name: "late_ferry's hand mark" });
    expect(img.getAttribute("class")).toContain("w-48");
    expect(within(section).queryByText(/no hand mark yet/)).toBeNull();

    const user = userEvent.setup();
    await user.click(within(section).getByRole("button", { name: "remove" }));
    expect(client.setHandMark).toHaveBeenCalledWith(null);
    expect(await screen.findByText("your hand mark is removed.")).toBeTruthy();

    await user.click(within(section).getByRole("button", { name: "redraw" }));
    expect(await screen.findByText("your hand mark")).toBeTruthy();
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
    expect(screen.getByRole("heading", { name: "your page" })).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "sign in" }));
    expect(await screen.findByText("choose a pen name")).toBeTruthy();
  });
});
