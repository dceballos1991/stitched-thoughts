import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedError } from "@/data/errors";
import { StitchedProvider } from "@/data/provider";
import { deriveStrands, localDate } from "@/domain/rules";
import type { ClientState, DailyLine, DailyWallCard, Me, Stitch, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ThreadView } from "./thread-view";
import { WallSheet } from "./wall-sheet";

/*
 * People and share doubles, mirroring reading.test.tsx: these tests
 * exercise this package's usage (the wall door, the head, placements)
 * without depending on those packages' internals.
 */
vi.mock("@/features/people", async () => {
  const React = await import("react");
  const { useClient, useStitched } = await import("@/data/provider");
  function MockFollowButton({ penName }: { penName: string }) {
    const client = useClient();
    const me = useStitched((state) => state.me);
    if (me === null || me.penName === penName) {
      return null;
    }
    const following = me.following.includes(penName);
    return React.createElement(
      "button",
      {
        type: "button",
        "aria-pressed": following,
        onClick: async () => {
          try {
            await client.toggleFollow(penName);
          } catch {
            // the double only records the call
          }
        },
      },
      following ? "Following" : "Follow",
    );
  }
  return {
    PenNameLink: ({ penName, className }: { penName: string; className?: string }) =>
      React.createElement("a", { href: `/w/${encodeURIComponent(penName)}`, className }, penName),
    FollowButton: MockFollowButton,
  };
});

vi.mock("@/features/share", async () => {
  const React = await import("react");
  return {
    ShareButton: ({ hideTrigger, open }: { hideTrigger?: boolean; open?: boolean }) =>
      open
        ? React.createElement("div", { "data-share-open": "" }, "share sheet")
        : hideTrigger
          ? null
          : React.createElement(
              "button",
              { type: "button", "aria-label": "share this thread" },
              "share",
            ),
    ShareStitchButton: ({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) =>
      React.createElement(
        "button",
        { type: "button", onClick: () => onOpenChange?.(true) },
        "share this stitch",
      ),
  };
});

const NOW = "2026-12-11T12:00:00.000Z";
const TODAY = localDate(NOW);
const HEAD: DailyLine = {
  id: "en-000",
  text: "the ferry was late again, and",
  date: TODAY,
  lang: "en",
};

function hoursAgo(hours: number): string {
  return new Date(Date.parse(NOW) - hours * 3_600_000).toISOString();
}

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "line-1",
    parentStitchId: null,
    hand: "hand-1",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "A continuation in somebody else's words.",
    createdAt: hoursAgo(5),
    ...partial,
  };
}

function makeThread(partial: Partial<Thread> & { id: string }): Thread {
  const base: Thread = {
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: hoursAgo(30),
    knottedAt: null,
    keptByMe: false,
    stitches: [],
    strands: [],
    ...partial,
  };
  const stitches = base.stitches.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: base.stitches[index - 1]?.id ?? null },
  );
  return {
    ...base,
    stitches,
    strands: partial.strands ?? deriveStrands({ stitches, knottedAt: base.knottedAt }),
  };
}

const lineThread = makeThread({
  id: "line-1",
  dailyLineId: HEAD.id,
  dailyLineHead: HEAD.text,
  stitches: [
    makeStitch({ id: "s1", text: "we waited on the wet platform together" }),
    makeStitch({ id: "s2", hand: "hand-2", text: "and the announcement said nothing at all", createdAt: hoursAgo(2) }),
  ],
});

const yesterdayThread = makeThread({
  id: "line-yesterday",
  dailyLineId: "en-001",
  /* The derived head for en-001 (integration round): served for every
     day alike, so a past thread typesets the head it began with. */
  dailyLineHead: "she left the kettle on while",
  stitches: [makeStitch({ id: "y1", threadId: "line-yesterday", text: "yesterday's continuation, still open" })],
});

const ordinaryThread = makeThread({
  id: "ordinary-1",
  stitches: [makeStitch({ id: "o1", threadId: "ordinary-1", text: "an ordinary opening, no line at all" })],
});

const knottedLineThread = makeThread({
  id: "line-knotted",
  dailyLineId: HEAD.id,
  dailyLineHead: HEAD.text,
  knottedAt: hoursAgo(1),
  stitches: [
    makeStitch({ id: "k1", threadId: "line-knotted", text: "the first hand begins" }),
    makeStitch({
      id: "k2",
      threadId: "line-knotted",
      hand: "hand-2",
      signature: "named",
      penName: "moth light",
      text: "a named hand closes it",
    }),
  ],
});

/** Wall targets live in the snapshot (for the report lookup); their authors never ought to reach the sheet. */
function wallThread(id: string, stitchId: string, text: string): Thread {
  return makeThread({
    id,
    dailyLineId: HEAD.id,
    stitches: [
      makeStitch({
        id: stitchId,
        threadId: id,
        signature: "named",
        penName: "secret writer",
        text,
      }),
    ],
  });
}

const WALL_THREADS: Thread[] = [
  wallThread("wall-1", "ws1", "first wall words about the harbour lights"),
  wallThread("wall-2", "ws2", "second wall words about a borrowed umbrella"),
  wallThread("wall-3", "ws3", "third wall words about the last train home"),
];

const DEFAULT_CARDS: DailyWallCard[] = WALL_THREADS.map((thread) => ({
  threadId: thread.id,
  text: thread.stitches[0]?.text ?? "",
}));

function makeMe(partial: Partial<Me> = {}): Me {
  const wordsUsedToday = partial.wordsUsedToday ?? 10;
  return {
    id: "me-1",
    penName: "wren",
    claimed: true,
    spoolByUnit: partial.spoolByUnit ?? { word: wordsUsedToday, char: 0 },
    keptDates: [],
    wordsUsedToday,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...partial,
  };
}

function makeState(partial: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe({ keptDates: [TODAY] }),
    threads: [lineThread, yesterdayThread, ordinaryThread, knottedLineThread, ...WALL_THREADS],
    notifications: [],
    seed: "tide",
    now: NOW,
    readLanguages: [],
    dailyLine: HEAD,
    ...partial,
  };
}

type FakeOptions = {
  wall?: (lineId: string) => Promise<DailyWallCard[]>;
  report?: (stitchId: string) => Promise<void>;
  /** false: a client grown without the wall seam (no getDailyWall at all) */
  includeWall?: boolean;
};

function makeFakeClient(options: FakeOptions = {}) {
  const listener = new Set<() => void>();
  const report = vi.fn(options.report ?? (async () => {}));
  const getDailyWall =
    options.includeWall === false
      ? undefined
      : vi.fn(options.wall ?? (async () => DEFAULT_CARDS));
  const state: ClientState = makeState();
  const client: StitchedClient = {
    subscribe(fn) {
      listener.add(fn);
      return () => {
        listener.delete(fn);
      };
    },
    getSnapshot: () => state,
    getServerSnapshot: () => state,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    signOutEverywhere: vi.fn(async () => {}),
    requestMagicLink: vi.fn(async () => {}),
    claimPenName: vi.fn(async () => {}),
    checkPenNameAvailability: vi.fn(async () => ({ available: true })),
    fetchFeedPage: vi.fn(async () => ({ cards: [], nextCursor: null })),
    fetchThread: vi.fn(async () => null),
    fetchProfilePage: vi.fn(async () => ({ profile: null, nextCursor: null })),
    fetchNotificationsPage: vi.fn(async () => ({ notifications: [], nextCursor: null })),
    getInviteCandidates: vi.fn(async () => []),
    fetchSeed: vi.fn(async () => ({ word: state.seed, gloss: null })),
    fetchSentInvites: vi.fn(async () => []),
    openThread: vi.fn(async () => lineThread),
    getDailyWall,
    search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({ threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 })),
    addStitch: vi.fn(async () => lineThread.stitches[0] as Stitch),
    knot: vi.fn(async () => {}),
    invite: vi.fn(async () => {}),
    toggleKeep: vi.fn(async () => {}),
    toggleFollow: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    report,
    markNotificationsRead: vi.fn(async () => {}),
    markThreadRead: vi.fn(async () => {}),
    setHandMark: vi.fn(async () => {}),
    saveDraft: vi.fn(async () => {}),
    discardDraft: vi.fn(async () => {}),
  };
  return { client, report, getDailyWall };
}

function renderWith(ui: ReactNode, options: FakeOptions = {}, state: ClientState = makeState()) {
  const fake = makeFakeClient(options);
  // The fake serves this state as its (static) snapshot.
  fake.client.getSnapshot = () => state;
  fake.client.getServerSnapshot = () => state;
  render(
    <StitchedProvider client={fake.client}>
      <Toaster>{ui}</Toaster>
    </StitchedProvider>,
  );
  return fake;
}

function renderWall(options: FakeOptions = {}, state: ClientState = makeState()) {
  return renderWith(<WallSheet lineId={HEAD.id} headText={HEAD.text} />, options, state);
}

function wallList(): HTMLElement {
  const list = document.querySelector<HTMLElement>("[data-daily-wall]");
  if (list === null) throw new Error("wall list not rendered");
  return list;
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
  if (!("showPopover" in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, "showPopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "block";
      },
    });
    Object.defineProperty(HTMLElement.prototype, "hidePopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "none";
      },
    });
    Object.defineProperty(HTMLElement.prototype, "togglePopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "block";
        return true;
      },
    });
  }
  if (typeof Element.prototype.animate !== "function") {
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: () => {
        const animation = {
          currentTime: 0,
          startTime: 0,
          onfinish: null as null | (() => void),
          oncancel: null as null | (() => void),
          finished: Promise.resolve(),
          pause() {},
          play() {},
          cancel() {},
          finish() {},
          commitStyles() {},
          get ready() {
            return Promise.resolve();
          },
        };
        queueMicrotask(() => {
          animation.onfinish?.();
        });
        return animation;
      },
    });
  }
});

describe("WallSheet", () => {
  it("offers the door with the plan's words and never opens itself", async () => {
    const user = userEvent.setup();
    renderWall();
    expect(screen.getByRole("button", { name: "see other lines from today." })).toBeTruthy();
    expect(document.querySelector("[data-daily-wall]")).toBeNull();
    expect(screen.queryByText("other lines from today.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    expect(await screen.findByText("other lines from today.")).toBeTruthy();
  });

  it("shows the served words only: no bylines, times, counts or colours, in served order", async () => {
    const user = userEvent.setup();
    renderWall();
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    await screen.findByText("first wall words about the harbour lights");
    const list = wallList();
    const texts = within(list)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(texts).toEqual(DEFAULT_CARDS.map((card) => card.text));
    // The author behind the snapshot stitches never reaches the sheet.
    expect(within(list).queryByText(/secret writer/)).toBeNull();
    expect(list.textContent).not.toMatch(/ago|hand|stitch \d/);
    expect(list.querySelectorAll("[data-thread]").length).toBe(0);
    // The head stands above the sample as context, without a knot of its own.
    const head = document.querySelector("[data-wall-head]");
    expect(head?.textContent).toContain(HEAD.text);
    expect(head?.querySelectorAll("button").length).toBe(0);
  });

  it("caps the sample at six even if a client serves more", async () => {
    const user = userEvent.setup();
    const eight: DailyWallCard[] = Array.from({ length: 8 }, (_, i) => ({
      threadId: `wall-extra-${i}`,
      text: `extra continuation number ${i + 1}`,
    }));
    renderWall({ wall: async () => eight });
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    await screen.findByText("extra continuation number 1");
    const links = within(wallList()).getAllByRole("link");
    expect(links).toHaveLength(6);
    expect(screen.queryByText("extra continuation number 7")).toBeNull();
  });

  it("clamps each card's words to five lines and still opens its thread (Opus taste round)", async () => {
    const user = userEvent.setup();
    const longText = Array.from({ length: 60 }, (_, i) => `word${i + 1}`).join(" ");
    renderWall({ wall: async () => [{ threadId: "wall-1", text: longText }] });
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    const link = await screen.findByRole("link", { name: `open this thread: ${longText}` });
    expect(link.className).toContain("line-clamp-5");
    /* Clamping is visual only: the whole text stays in the accessible
       name and the tap still lands on the thread composer. */
    expect(link.getAttribute("href")).toBe(`/t/wall-1#${"add"}`);
  });

  it("says few lines so far when the wall is empty", async () => {
    const user = userEvent.setup();
    renderWall({ wall: async () => [] });
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    expect(await screen.findByText("few lines so far.")).toBeTruthy();
    expect(document.querySelector("[data-daily-wall]")).toBeNull();
  });

  it("waits quietly while the sample is on its way", async () => {
    const user = userEvent.setup();
    let resolveWall: (cards: DailyWallCard[]) => void = () => {};
    const pending = new Promise<DailyWallCard[]>((resolve) => {
      resolveWall = resolve;
    });
    renderWall({ wall: () => pending });
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    expect(screen.getByText("loading.")).toBeTruthy();
    resolveWall(DEFAULT_CARDS);
    expect(await screen.findByText("first wall words about the harbour lights")).toBeTruthy();
    expect(screen.queryByText("loading.")).toBeNull();
  });

  it("taps a card through to its thread composer and closes the sheet", async () => {
    const user = userEvent.setup();
    renderWall();
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    await screen.findByText("first wall words about the harbour lights");
    const link = within(wallList()).getByRole("link", {
      name: "open this thread: first wall words about the harbour lights",
    });
    // Split so the token checker does not read the composer hash as a colour.
    expect(link.getAttribute("href")).toBe(`/t/wall-1#${"add"}`);
    await user.click(link);
    await waitFor(() => expect(screen.queryByText("other lines from today.")).toBeNull());
  });

  it("keeps the sample stable across close and reopen (ruling T3)", async () => {
    const user = userEvent.setup();
    const fake = renderWall();
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    await screen.findByText("first wall words about the harbour lights");
    const firstOrder = within(wallList())
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    await user.click(screen.getByRole("button", { name: "close" }));
    await waitFor(() => expect(screen.queryByText("other lines from today.")).toBeNull());
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    await screen.findByText("first wall words about the harbour lights");
    const secondOrder = within(wallList())
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(secondOrder).toEqual(firstOrder);
    expect(fake.getDailyWall).toHaveBeenCalledWith(HEAD.id);
  });

  it("removes a reported card at once and says so", async () => {
    const user = userEvent.setup();
    const fake = renderWall();
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    await screen.findByText("first wall words about the harbour lights");
    const buttons = within(wallList()).getAllByRole("button", { name: "report this line" });
    await user.click(buttons[0] as HTMLElement);
    expect(await screen.findByText("reported.")).toBeTruthy();
    expect(fake.report).toHaveBeenCalledWith("ws1");
    expect(screen.queryByText("first wall words about the harbour lights")).toBeNull();
    expect(within(wallList()).getAllByRole("link")).toHaveLength(2);
  });

  it("removes the card on a duplicate report too, saying already reported", async () => {
    const user = userEvent.setup();
    renderWall({
      report: async () => {
        throw new StitchedError("not-allowed", "already reported");
      },
    });
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    await screen.findByText("first wall words about the harbour lights");
    const buttons = within(wallList()).getAllByRole("button", { name: "report this line" });
    await user.click(buttons[1] as HTMLElement);
    expect(await screen.findByText("already reported.")).toBeTruthy();
    expect(screen.queryByText("second wall words about a borrowed umbrella")).toBeNull();
    expect(screen.queryByText("first wall words about the harbour lights")).toBeTruthy();
  });

  it("keeps the card when a report fails for another reason", async () => {
    const user = userEvent.setup();
    renderWall({
      report: async () => {
        throw new Error("boom");
      },
    });
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    await screen.findByText("first wall words about the harbour lights");
    const buttons = within(wallList()).getAllByRole("button", { name: "report this line" });
    await user.click(buttons[0] as HTMLElement);
    expect(await screen.findByText("something went wrong. try again.")).toBeTruthy();
    expect(screen.queryByText("first wall words about the harbour lights")).toBeTruthy();
  });

  it("renders no door at all for a client without the wall seam", () => {
    renderWall({ includeWall: false });
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
  });
});

describe("ThreadView wall door, head and meta (WP3)", () => {
  function renderThread(thread: Thread, state: ClientState, options: FakeOptions = {}) {
    return renderWith(<ThreadView thread={thread} variant="full" />, options, state);
  }

  it("shows the door on today's line thread after a publish today, closed", () => {
    renderThread(lineThread, makeState());
    expect(screen.getByRole("button", { name: "see other lines from today." })).toBeTruthy();
    // Offered, not imposed: nothing opened by itself.
    expect(document.querySelector("[data-daily-wall]")).toBeNull();
  });

  it("hides the door before any publish today", () => {
    renderThread(lineThread, makeState({ me: makeMe({ keptDates: [] }) }));
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
  });

  it("hides the door signed out", () => {
    renderThread(lineThread, makeState({ me: null }));
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
  });

  it("hides the door on an ordinary thread after a publish today (Opus taste round)", () => {
    /* The thread door stands only on threads opened from today's line;
       the today block offers the wall separately after a publish. */
    const fake = renderThread(ordinaryThread, makeState());
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
    expect(fake.getDailyWall).not.toHaveBeenCalled();
  });

  it("hides the door on an ordinary thread before any publish today", () => {
    renderThread(ordinaryThread, makeState({ me: makeMe({ keptDates: [] }) }));
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
  });

  it("hides the door on yesterday's line thread: yesterday's wall does not exist", () => {
    renderThread(yesterdayThread, makeState());
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
  });

  it("hides the door when today has no line", () => {
    renderThread(lineThread, makeState({ dailyLine: null }));
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
  });

  it("hides the door for a client without getDailyWall", () => {
    renderThread(lineThread, makeState(), { includeWall: false });
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
  });

  it("opens the wall from the thread door with today's line as context", async () => {
    const user = userEvent.setup();
    const fake = renderThread(lineThread, makeState());
    await user.click(screen.getByRole("button", { name: "see other lines from today." }));
    expect(await screen.findByText("first wall words about the harbour lights")).toBeTruthy();
    expect(fake.getDailyWall).toHaveBeenCalledWith(HEAD.id);
    const head = document.querySelector("[data-wall-head]");
    expect(head?.textContent).toContain(HEAD.text);
  });

  it("typesets today's head above stitch one, with no knot, number, colour or label of its own", () => {
    renderThread(lineThread, makeState());
    const head = document.querySelector<HTMLElement>("[data-daily-line-head]");
    expect(head).not.toBeNull();
    /* No label stands over the head, but on the full page the naming
       trails the words on their own line (F10), so the fragment reads
       as a given rather than a truncated stitch. */
    expect(head?.textContent).toContain("began with today's line.");
    expect(head?.textContent).toContain(HEAD.text);
    expect(head?.querySelectorAll("button").length).toBe(0);
    expect(head?.querySelectorAll("[data-thread]").length).toBe(0);
    expect(screen.getByText("began with today's line.")).toBeTruthy();
    // Stitch numbers belong to real stitches only: one and two, never a head.
    expect(screen.getByRole("button", { name: /stitch 1 of 2/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /stitch 3/ })).toBeNull();
  });

  it("keeps the meta line on yesterday's thread and typesets its past head from the derived field", () => {
    renderThread(yesterdayThread, makeState());
    expect(screen.getByText("began with today's line.")).toBeTruthy();
    const head = document.querySelector<HTMLElement>("[data-daily-line-head]");
    expect(head?.textContent).toContain("she left the kettle on while");
    // Still a given, not a hand: no knot button of its own.
    expect(head?.querySelectorAll("button").length).toBe(0);
    expect(head?.querySelectorAll("[data-thread]").length).toBe(0);
  });

  it("shows neither head nor meta on an ordinary thread", () => {
    renderThread(ordinaryThread, makeState());
    expect(screen.queryByText("began with today's line.")).toBeNull();
    expect(document.querySelector("[data-daily-line-head]")).toBeNull();
  });

  it("typesets a past day's head on the feed card too, from the derived field and with no label over it", () => {
    renderWith(<ThreadView thread={yesterdayThread} variant="card" />, {}, makeState());
    const headText = document.querySelector("[data-daily-line-head]")?.textContent ?? "";
    expect(headText).toContain("she left the kettle on while");
    expect(headText).not.toContain("today's line.");
    expect(screen.getByText("began with today's line.")).toBeTruthy();
  });

  it("carries head and meta on the feed card too", () => {
    renderWith(<ThreadView thread={lineThread} variant="card" />, {}, makeState());
    expect(document.querySelector("[data-daily-line-head]")?.textContent).toContain(HEAD.text);
    expect(screen.getByText("began with today's line.")).toBeTruthy();
    // The card door stays in the feed; the wall door lives on the thread.
    expect(screen.queryByRole("button", { name: "see other lines from today." })).toBeNull();
  });

  it("keeps the head out of the colophon", () => {
    renderThread(knottedLineThread, makeState());
    const colophon = document.querySelector("[data-colophon]");
    expect(colophon).not.toBeNull();
    expect(colophon?.textContent).toContain("moth light");
    expect(colophon?.textContent).not.toContain(HEAD.text);
  });
});
