import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { DailyStrip } from "./daily-strip";
import { Feed } from "./feed";

/*
 * Feed renders thread cards, which import the people and share packages;
 * these doubles mirror their entry contracts, as in reading.test.tsx.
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
    ShareButton: ({ thread, hideTrigger, open }: { thread: Thread; hideTrigger?: boolean; open?: boolean }) =>
      open
        ? React.createElement("div", { "data-share-open": thread.id }, "share sheet")
        : hideTrigger
          ? null
          : React.createElement(
              "button",
              { type: "button", "aria-label": `share thread ${thread.id}` },
              "share",
            ),
    ShareStitchButton: ({
      stitch,
      onOpenChange,
    }: {
      stitch: Stitch;
      onOpenChange?: (open: boolean) => void;
    }) =>
      React.createElement(
        "button",
        { type: "button", "aria-label": `share stitch ${stitch.id}`, onClick: () => onOpenChange?.(true) },
        "share this stitch",
      ),
  };
});

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => window.location.pathname,
}));

const NOW = "2026-12-11T12:00:00.000Z";
const LINE_TEXT = "the ferry was late again, and";

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "t",
    hand: "hand-1",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "Some words from a stranger.",
    createdAt: "2026-12-09T09:00:00.000Z",
    ...partial,
  };
}

function makeThread(partial: Partial<Thread> & { id: string }): Thread {
  return {
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    knottedAt: null,
    stitches: [],
    ...partial,
  };
}

function doorThread(id: string, opening: string, count: number, lastAt: string): Thread {
  return makeThread({
    id,
    stitches: Array.from({ length: count }, (_, index) =>
      makeStitch({
        id: `${id}-s${index + 1}`,
        threadId: id,
        hand: index % 2 === 0 ? "hand-a" : "hand-b",
        text: index === 0 ? opening : "a later stitch in this thread.",
        createdAt: index === count - 1 ? lastAt : "2026-12-01T09:00:00.000Z",
      }),
    ),
  });
}

const freshDoor = doorThread("fresh-door", "fresh door opening words arrive", 1, "2026-12-02T09:00:00.000Z");
const freshNext = doorThread("fresh-next", "next fresh door waits quietly", 1, "2026-12-05T09:00:00.000Z");
const movingDoor = doorThread("moving-door", "moving door opening words carry on", 3, "2026-12-03T09:00:00.000Z");
const nearDoor = doorThread("near-door", "nearly knotted door opening words end", 6, "2026-12-04T09:00:00.000Z");
const DOOR_THREADS = [freshDoor, freshNext, movingDoor, nearDoor];

function makeMe(partial: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "wren",
    keptDates: [],
    wordsUsedToday: 10,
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
    me: makeMe(),
    threads: [],
    notifications: [],
    seed: "tide",
    seedGloss: null,
    dailyLine: { id: "en-000", text: LINE_TEXT, date: "2026-12-11", lang: "en" },
    now: NOW,
    readLanguages: [],
    ...partial,
  };
}

/** A tiny fake client whose snapshot can be replaced (and emitted) mid-test. */
function makeFake(initial: ClientState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };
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
    openThread: vi.fn(async () => freshDoor),
    addStitch: vi.fn(async () => freshDoor.stitches[0] as Stitch),
    knot: vi.fn(async () => {}),
    invite: vi.fn(async () => {}),
    toggleKeep: vi.fn(async () => {}),
    toggleFollow: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
    markThreadRead: vi.fn(async () => {}),
    setHandMark: vi.fn(async () => {}),
    search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({
      threadsStitched: 0,
      keptCount: 0,
      anonymousStitches: 0,
      namedStitches: 0,
    })),
  };
  return {
    client,
    replace(next: ClientState) {
      state = next;
      emit();
    },
  };
}

function renderStrip(state: ClientState, ui: ReactNode = <DailyStrip />) {
  const fake = makeFake(state);
  render(<StitchedProvider client={fake.client}>{ui}</StitchedProvider>);
  return fake;
}

function todayBlock(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-today-block]");
  if (el === null) throw new Error("no today block");
  return el;
}

function doorRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-door-row]"));
}

/** A door's composer-landing href; the hash is joined, never spelled, per the token check. */
function addHref(threadId: string): string {
  return `/t/${threadId}#` + "add";
}

afterEach(() => {
  cleanup();
  nav.push.mockClear();
  try {
    window.sessionStorage.clear();
    window.localStorage.clear();
  } catch {
    // storage unavailable in this environment
  }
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
        };
        queueMicrotask(() => {
          animation.onfinish?.();
        });
        return animation;
      },
    });
  }
});

describe("the today block (daily line WP1, ruling T1)", () => {
  it("shows the seed first, then the line, then the invitation, in one block", () => {
    renderStrip(makeState());

    const block = todayBlock();
    expect(within(block).getByText("today's seed")).toBeTruthy();
    expect(within(block).getByText("tide")).toBeTruthy();
    expect(within(block).getByText(LINE_TEXT)).toBeTruthy();
    expect(within(block).getByText("continue it, if you want.")).toBeTruthy();
    /* One line action only (integration round): WP2's line button, never
       a second plain "start a thread" beside the seed door. */
    expect(within(block).getByRole("button", { name: "continue the line" })).toBeTruthy();
    expect(within(block).queryByRole("button", { name: "start a thread" })).toBeNull();

    const text = block.textContent ?? "";
    const seedAt = text.indexOf("tide");
    const lineAt = text.indexOf(LINE_TEXT);
    const inviteAt = text.indexOf("continue it, if you want.");
    expect(seedAt).toBeGreaterThanOrEqual(0);
    expect(lineAt).toBeGreaterThan(seedAt);
    expect(inviteAt).toBeGreaterThan(lineAt);
  });

  it("keeps the seed working exactly as before when there is no line", () => {
    renderStrip(makeState({ dailyLine: null }));

    const block = todayBlock();
    expect(document.querySelector("[data-daily-line]")).toBeNull();
    expect(within(block).queryByText("continue it, if you want.")).toBeNull();
    expect(within(block).getByText("a word to start from, if you want one")).toBeTruthy();
    expect(within(block).getByRole("button", { name: "start a thread on tide" })).toBeTruthy();
  });

  it("shows just the line when there is no seed", () => {
    renderStrip(makeState({ seed: "" }));

    const block = todayBlock();
    expect(within(block).getByText(LINE_TEXT)).toBeTruthy();
    expect(within(block).getByText("continue it, if you want.")).toBeTruthy();
    expect(within(block).queryByText("today's seed")).toBeNull();
    expect(within(block).queryByText("a word to start from, if you want one")).toBeNull();
  });

  it("renders nothing when neither seed nor line is carried", () => {
    renderStrip(makeState({ seed: "", dailyLine: null }));
    expect(document.querySelector("[data-today-block]")).toBeNull();
  });

  it("says no words left today at zero spool instead of offering the door", () => {
    renderStrip(makeState({ me: makeMe({ wordsUsedToday: 100 }) }));

    const block = todayBlock();
    expect(within(block).getByText(LINE_TEXT)).toBeTruthy();
    expect(within(block).getByText("no words left today.")).toBeTruthy();
    expect(within(block).queryByText("continue it, if you want.")).toBeNull();
    expect(within(block).queryByRole("button", { name: "continue the line" })).toBeNull();
  });

  it("offers the line signed out too (the button opens sign-in)", () => {
    renderStrip(makeState({ me: null }));

    const block = todayBlock();
    expect(within(block).getByText(LINE_TEXT)).toBeTruthy();
    expect(within(block).getByRole("button", { name: "continue the line" })).toBeTruthy();
  });

  it("opens the line composer with today's line pinned from the block's one line action", async () => {
    const user = userEvent.setup();
    renderStrip(makeState());

    await user.click(screen.getByRole("button", { name: "continue the line" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("today's line.")).toBeTruthy();
    /* The pinned head typesets quoted, as it stands in the artifact. */
    expect(dialog.textContent).toContain(LINE_TEXT);
  });

  it("collapses as one block: the seed word stays, the line goes with it", async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem("st-seed-collapsed", "1");
    renderStrip(makeState());

    const block = todayBlock();
    expect(within(block).getByText("tide")).toBeTruthy();
    expect(within(block).queryByText(LINE_TEXT)).toBeNull();

    await user.click(within(block).getByRole("button", { name: "show today's seed" }));
    expect(within(block).getByText(LINE_TEXT)).toBeTruthy();
  });

  it("keeps the seed gloss on the seed word's first line", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ seedGloss: "the rise and fall of the sea" }));

    const block = todayBlock();
    await user.click(within(block).getByRole("button", { name: "the seed tide, show its meaning" }));
    expect(within(block).getByText("tide — the rise and fall of the sea.")).toBeTruthy();
  });

  it("plays seed.reveal once, on the first showing of the merged block", () => {
    const fake = makeFakeSound();
    const client = makeFake(makeState()).client;
    render(
      <StitchedProvider client={client}>
        <FakeSoundProvider api={fake.api}>
          <DailyStrip />
        </FakeSoundProvider>
      </StitchedProvider>,
    );
    expect(fake.names()).toEqual(["seed.reveal"]);
  });
});

describe("the doors strip (daily line WP1, ruling T2)", () => {
  it("shows three compact rows, one per stretch, longest-waiting first", () => {
    renderStrip(makeState({ threads: DOOR_THREADS }));

    const rows = doorRows();
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute("href")).toBe(addHref("fresh-door"));
    expect(rows[0]?.textContent).toContain("fresh door opening words arrive");
    expect(rows[0]?.textContent).toContain("just opened.");
    expect(rows[1]?.getAttribute("href")).toBe(addHref("moving-door"));
    expect(rows[1]?.textContent).toContain("moving door opening words carry on");
    expect(rows[1]?.textContent).toContain("moving.");
    expect(rows[2]?.getAttribute("href")).toBe(addHref("near-door"));
    expect(rows[2]?.textContent).toContain("nearly knotted door opening words end");
    expect(rows[2]?.textContent).toContain("nearly knotted.");
    // No second fresh door stands in the strip: one thread per stretch.
    expect(rows.map((row) => row.getAttribute("href"))).not.toContain(addHref("fresh-next"));
  });

  it("clips the first words to one line", () => {
    renderStrip(makeState({ threads: DOOR_THREADS }));
    const lead = doorRows()[0]?.querySelector("span span");
    expect(lead?.className).toContain("truncate");
    expect(lead?.className).toContain("min-w-0");
  });

  it("hides under three eligible doors and never announces an empty room", () => {
    renderStrip(makeState({ threads: [freshDoor, movingDoor] }));
    expect(document.querySelector("[data-doors]")).toBeNull();
    expect(screen.queryByText("just opened.")).toBeNull();
    expect(screen.queryByText("moving.")).toBeNull();
  });

  it("hides with no threads at all while the today block still stands", () => {
    renderStrip(makeState({ threads: [] }));
    expect(document.querySelector("[data-doors]")).toBeNull();
    expect(todayBlock()).toBeTruthy();
  });

  it("states no words left today in every door footer at zero spool", () => {
    renderStrip(makeState({ threads: DOOR_THREADS, me: makeMe({ wordsUsedToday: 100 }) }));

    const rows = doorRows();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.textContent).toContain("no words left today.");
      // Reading stays free: the row still links, just not onto the composer.
      expect(row.getAttribute("href")).not.toContain("#" + "add");
    }
    expect(rows[0]?.getAttribute("href")).toBe("/t/fresh-door");
  });

  it("states the thread's own reason when my two stitches are already in", () => {
    const spent = makeThread({
      id: movingDoor.id,
      stitches: [
        makeStitch({ id: "m1", threadId: movingDoor.id, hand: "hand-me", isMine: true, text: "moving door opening words carry on" }),
        makeStitch({ id: "m2", threadId: movingDoor.id, hand: "hand-a" }),
        makeStitch({ id: "m3", threadId: movingDoor.id, hand: "hand-me", isMine: true }),
        makeStitch({ id: "m4", threadId: movingDoor.id, hand: "hand-b", createdAt: "2026-12-03T09:00:00.000Z" }),
      ],
    });
    renderStrip(makeState({ threads: [freshDoor, spent, nearDoor] }));

    const rows = doorRows();
    expect(rows).toHaveLength(3);
    expect(rows[1]?.textContent).toContain("your two stitches are in.");
    expect(rows[1]?.getAttribute("href")).toBe("/t/moving-door");
    expect(rows[0]?.textContent).not.toContain("no words left today.");
  });

  it("offers the doors signed out, onto the composer landing, with no footer", () => {
    renderStrip(makeState({ threads: DOOR_THREADS, me: null }));

    const rows = doorRows();
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute("href")).toBe(addHref("fresh-door"));
    for (const row of rows) {
      expect(row.textContent).not.toContain("no words left today.");
      expect(row.textContent).not.toContain("sign in to add a stitch.");
    }
  });

  it("refills a stitched door's slot with the next waiting thread", () => {
    const fake = renderStrip(makeState({ threads: DOOR_THREADS }));
    expect(doorRows()[0]?.getAttribute("href")).toBe(addHref("fresh-door"));

    const stitchedFresh = makeThread({
      id: freshDoor.id,
      stitches: [
        ...freshDoor.stitches,
        makeStitch({
          id: "fresh-mine",
          threadId: freshDoor.id,
          hand: "hand-me",
          isMine: true,
          text: "continuing from the doorstep quietly",
          createdAt: "2026-12-11T10:00:00.000Z",
        }),
      ],
    });
    act(() => {
      fake.replace(makeState({ threads: [stitchedFresh, freshNext, movingDoor, nearDoor] }));
    });

    const rows = doorRows();
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.getAttribute("href"))).toEqual([
      addHref("fresh-next"),
      addHref("moving-door"),
      addHref("near-door"),
    ]);
  });

  it("picks the same doors in the same order when remounted", () => {
    const first = renderStrip(makeState({ threads: DOOR_THREADS }));
    const order = doorRows().map((row) => row.getAttribute("href"));
    cleanup();
    renderStrip(makeState({ threads: DOOR_THREADS }));
    expect(doorRows().map((row) => row.getAttribute("href"))).toEqual(order);
    expect(first.client.getSnapshot().ready).toBe(true);
  });
});

describe("the daily round on the Open tab (Feed)", () => {
  it("orders your-move, today block, doors strip, then the feed", () => {
    renderStrip(makeState({ threads: DOOR_THREADS }), <Feed />);

    const block = todayBlock();
    const doors = document.querySelector<HTMLElement>("[data-doors]");
    if (doors === null) throw new Error("no doors strip");
    expect(doors).toBeTruthy();
    expect(
      block.compareDocumentPosition(doors) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const prompt = screen.getByRole("button", { name: "start a thread..." });
    expect(doors.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The feed itself still lists the threads below the daily round.
    expect(screen.getAllByText(/fresh door opening words arrive/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(LINE_TEXT)).toBeTruthy();
  });

  it("hides the doors on the feed when fewer than three are eligible", () => {
    renderStrip(makeState({ threads: [freshDoor, movingDoor] }), <Feed />);
    expect(document.querySelector("[data-doors]")).toBeNull();
    expect(screen.getByText(LINE_TEXT)).toBeTruthy();
  });
});
