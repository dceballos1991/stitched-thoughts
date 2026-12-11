import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { Feed } from "./feed";
import { ThreadView } from "./thread-view";

const NOW = "2026-12-11T12:00:00.000Z";

function hoursAgo(hours: number): string {
  return new Date(Date.parse(NOW) - hours * 3_600_000).toISOString();
}

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "open-1",
    hand: "hand-1",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "Some words from a stranger.",
    createdAt: hoursAgo(5),
    ...partial,
  };
}

function makeThread(partial: Partial<Thread> & { id: string }): Thread {
  return {
    form: "story",
    title: null,
    createdAt: hoursAgo(30),
    knottedAt: null,
    stitches: [],
    ...partial,
  };
}

const openThread = makeThread({
  id: "open-1",
  title: "The tide was turning",
  stitches: [
    makeStitch({ id: "s1", hand: "hand-1", text: "The tide was turning before any of us arrived." }),
    makeStitch({
      id: "s2",
      hand: "hand-2",
      signature: "named",
      penName: "moth light",
      text: "We stood still and let the cold water take our shoes.",
      createdAt: hoursAgo(3),
    }),
    makeStitch({
      id: "s3",
      hand: "hand-3",
      text: "Something answered from further out, patient as stone.",
      createdAt: hoursAgo(2),
    }),
  ],
});

const knottedThread = makeThread({
  id: "knotted-1",
  form: "fragment",
  title: "A finished thing",
  knottedAt: hoursAgo(1),
  stitches: [
    makeStitch({ id: "k1", threadId: "knotted-1", text: "It began quietly enough." }),
    makeStitch({ id: "k2", threadId: "knotted-1", hand: "hand-2", text: "Then it would not stop." }),
  ],
});

const longWords = Array.from({ length: 120 }, (_, i) => `w${i + 1}`).join(" ");
const longThread = makeThread({
  id: "long-1",
  stitches: [makeStitch({ id: "l1", threadId: "long-1", text: longWords })],
});

const followingThread = makeThread({
  id: "following-1",
  title: "Written by moth light",
  stitches: [
    makeStitch({
      id: "f1",
      threadId: "following-1",
      hand: "hand-9",
      signature: "named",
      penName: "moth light",
      text: "A thread from a pen name you follow.",
    }),
  ],
});

function makeMe(partial: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "wren",
    keptDates: [],
    wordsUsedToday: 10,
    lastSignature: null,
    following: ["moth light"],
    keeps: [],
    blockedHands: [],
    ...partial,
  };
}

function makeState(partial: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe(),
    threads: [openThread, knottedThread, longThread, followingThread],
    notifications: [],
    seed: "tide",
    now: NOW,
    ...partial,
  };
}

/** A tiny fake client for these tests only. State changes emit to subscribers. */
function makeFakeClient(initial: ClientState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const client: StitchedClient & {
    report: ReturnType<typeof vi.fn>;
    block: ReturnType<typeof vi.fn>;
    knot: ReturnType<typeof vi.fn>;
    toggleFollow: ReturnType<typeof vi.fn>;
    toggleKeep: ReturnType<typeof vi.fn>;
  } = {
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
    openThread: vi.fn(async () => openThread),
    addStitch: vi.fn(async () => openThread.stitches[0] as Stitch),
    knot: vi.fn(async (threadId: string) => {
      state = {
        ...state,
        threads: state.threads.map((thread) =>
          thread.id === threadId ? { ...thread, knottedAt: NOW } : thread,
        ),
      };
      emit();
    }),
    toggleKeep: vi.fn(async (threadId: string) => {
      const me = state.me;
      if (me === null) return;
      const keeps = me.keeps.includes(threadId)
        ? me.keeps.filter((id) => id !== threadId)
        : [...me.keeps, threadId];
      state = { ...state, me: { ...me, keeps } };
      emit();
    }),
    toggleFollow: vi.fn(async (penName: string) => {
      const me = state.me;
      if (me === null) return;
      const following = me.following.includes(penName)
        ? me.following.filter((name) => name !== penName)
        : [...me.following, penName];
      state = { ...state, me: { ...me, following } };
      emit();
    }),
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
  };
  return client;
}

function renderWith(state: ClientState, ui: ReactNode) {
  const client = makeFakeClient(state);
  render(
    <StitchedProvider client={client}>
      <Toaster>{ui}</Toaster>
    </StitchedProvider>,
  );
  return client;
}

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
});

describe("Feed tabs", () => {
  it("switches between open, knotted and following threads", async () => {
    const user = userEvent.setup();
    renderWith(makeState(), <Feed />);

    expect(screen.getByText("The tide was turning")).toBeTruthy();
    expect(screen.queryByText("A finished thing")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Knotted" }));
    expect(await screen.findByText("A finished thing")).toBeTruthy();
    expect(screen.queryByText("The tide was turning")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Following" }));
    expect(await screen.findByText("Written by moth light")).toBeTruthy();
    expect(screen.queryByText("A finished thing")).toBeNull();
  });

  it("shows a quiet intro above the tabs when signed out", () => {
    renderWith(makeState({ me: null }), <Feed />);
    expect(screen.getByText("A few words a day.")).toBeTruthy();
    expect(screen.getByText("Threads written by many hands.")).toBeTruthy();
    expect(screen.getByText("Tap a knot to see who wrote what.")).toBeTruthy();
  });

  it("shows plain empty states", async () => {
    const user = userEvent.setup();
    renderWith(makeState({ me: makeMe({ following: [] }), threads: [] }), <Feed />);

    expect(screen.getByText("Nothing open right now. Start a thread.")).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "Following" }));
    expect(
      screen.getByText("Follow a pen name from any stitch to see their threads here."),
    ).toBeTruthy();
  });
});

describe("ThreadView card", () => {
  it("truncates a long thread at about 90 words and links onward", () => {
    renderWith(makeState(), <ThreadView thread={longThread} variant="card" />);

    const whole = screen.getByRole("link", { name: "read the whole thread" });
    expect(whole.getAttribute("href")).toBe("/t/long-1");

    const add = screen.getByRole("link", { name: "add a stitch" });
    expect(add.getAttribute("href")).toContain("/t/long-1");
    expect(add.getAttribute("href")).toContain("add");

    const text = document.querySelector("[data-stitch-text]")?.textContent ?? "";
    expect(text).toContain("w90");
    expect(text).not.toContain("w91");
  });

  it("does not link to the whole thread when the card shows it all", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="card" />);
    expect(screen.queryByRole("link", { name: "read the whole thread" })).toBeNull();
    expect(screen.getByRole("link", { name: "add a stitch" })).toBeTruthy();
  });

  it("shows the opening words in italic when there is no title", () => {
    renderWith(makeState(), <ThreadView thread={longThread} variant="card" />);
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading.textContent).toContain("w1 w2 w3");
    expect(heading.querySelector("span.italic")).toBeTruthy();
  });

  it("toggles keep for a signed-in reader, and hides it signed out", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={openThread} variant="card" />);

    const keep = screen.getByRole("button", { name: "Keep" });
    expect(keep.getAttribute("aria-pressed")).toBe("false");
    await user.click(keep);
    expect(client.toggleKeep).toHaveBeenCalledWith("open-1");
    await waitFor(() => expect(keep.getAttribute("aria-pressed")).toBe("true"));
  });

  it("hides keep when signed out", () => {
    renderWith(makeState({ me: null }), <ThreadView thread={openThread} variant="card" />);
    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
  });
});

describe("the reveal", () => {
  it("focuses a knot to lift its stitch out: byline shows, others dim", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);

    expect(screen.getByText("moth light")).toBeTruthy();
    expect(screen.getByText(/stitch 2 of 3/)).toBeTruthy();

    const activeRow = document.querySelector('[data-stitch-index="1"]');
    const dimmedRow = document.querySelector('[data-stitch-index="0"]');
    expect(activeRow?.getAttribute("data-active")).toBe("true");
    expect(dimmedRow?.getAttribute("data-dimmed")).toBe("true");
    expect(dimmedRow?.className).toContain("opacity-40");
  });

  it("names an anonymous stitch Anonymous", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 1 of 3 by Anonymous" });
    fireEvent.focusIn(knot);

    expect(screen.getByText("Anonymous")).toBeTruthy();
  });

  it("settles back on Escape", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 1 of 3 by Anonymous" });
    fireEvent.focusIn(knot);
    expect(screen.getByText("Anonymous")).toBeTruthy();

    fireEvent.keyDown(knot, { key: "Escape" });

    expect(screen.queryByText("Anonymous")).toBeNull();
    expect(document.querySelector("[data-active]")).toBeNull();
  });

  it("reports and blocks from the note, with a quiet toast", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);

    await user.click(screen.getByRole("button", { name: "Report" }));
    expect(client.report).toHaveBeenCalledWith("s2");
    expect(await screen.findByText("Reported. Thank you.")).toBeTruthy();
  });

  it("blocks the hand from the note", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);

    await user.click(screen.getByRole("button", { name: "Block" }));
    expect(client.block).toHaveBeenCalledWith({ threadId: "open-1", hand: "hand-2" });
    expect(await screen.findByText("Blocked. You won't see this hand.")).toBeTruthy();
  });

  it("follows a pen name from the note", async () => {
    const user = userEvent.setup();
    const client = renderWith(
      makeState({ me: makeMe({ following: [] }) }),
      <ThreadView thread={openThread} variant="full" />,
    );

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);

    const follow = screen.getByRole("button", { name: "Follow" });
    expect(follow.getAttribute("aria-pressed")).toBe("false");
    await user.click(follow);
    expect(client.toggleFollow).toHaveBeenCalledWith("moth light");
    expect(await screen.findByRole("button", { name: "Following" })).toBeTruthy();
  });

  it("keeps line breaks for poems", () => {
    const poem = makeThread({
      id: "poem-1",
      form: "poem",
      stitches: [
        makeStitch({
          id: "p1",
          threadId: "poem-1",
          text: "first line\nsecond line\nthird line",
        }),
      ],
    });
    renderWith(makeState(), <ThreadView thread={poem} variant="full" />);

    const paragraph = document.querySelector("[data-stitch-text] p");
    expect(paragraph?.className).toContain("whitespace-pre-line");
  });
});

describe("ThreadView full", () => {
  it("asks before knotting, then knots the thread", async () => {
    const user = userEvent.setup();
    const mine = makeThread({
      id: "mine-1",
      title: "Mine to knot",
      stitches: [
        makeStitch({ id: "m1", threadId: "mine-1", isMine: true, signature: "named", penName: "wren" }),
        makeStitch({ id: "m2", threadId: "mine-1", hand: "hand-2", text: "Another hand joins." }),
        makeStitch({ id: "m3", threadId: "mine-1", hand: "hand-3", text: "And a third voice." }),
      ],
    });
    const client = renderWith(makeState(), <ThreadView thread={mine} variant="full" />);

    expect(screen.getByRole("link", { name: /Back to all threads/ }).getAttribute("href")).toBe("/");

    await user.click(screen.getByRole("button", { name: "knot it" }));
    expect(
      await screen.findByText("It will be complete and no one can add to it."),
    ).toBeTruthy();

    const confirmButtons = screen
      .getAllByRole("button", { name: "knot it", hidden: true })
      .filter((button) => button.closest('[role="dialog"]') !== null);
    expect(confirmButtons).toHaveLength(1);
    await user.click(confirmButtons[0] as HTMLElement);
    expect(client.knot).toHaveBeenCalledWith("mine-1");
  });
});
