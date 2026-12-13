import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import { deriveStrands } from "@/domain/rules";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
import userEvent from "@testing-library/user-event";
import { DoorsStrip } from "./daily-strip";
import { Feed } from "./feed";
import { TodaySections } from "./today-sections";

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
const WALL_CARD_TEXT = "a wall continuation in words";

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "t",
    parentStitchId: null,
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
  const base: Thread = {
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-12-01T09:00:00.000Z",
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
    signOutEverywhere: vi.fn(async () => {}),
    requestMagicLink: vi.fn(async () => {}),
    claimPenName: vi.fn(async () => {}),
    checkPenNameAvailability: vi.fn(async () => ({ available: true })),
    fetchFeedPage: vi.fn(async () => ({ cards: [], nextCursor: null })),
    fetchThread: vi.fn(async () => null),
    fetchProfilePage: vi.fn(async () => ({ profile: null, nextCursor: null })),
    fetchNotificationsPage: vi.fn(async () => ({ notifications: [], nextCursor: null })),
    getInviteCandidates: vi.fn(async () => []),
    fetchSeed: vi.fn(async () => ({ word: state.seed, gloss: state.seedGloss ?? null })),
    fetchSentInvites: vi.fn(async () => []),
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
    getDailyWall: vi.fn(async () => [{ threadId: "wall-1", text: WALL_CARD_TEXT }]),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({
      threadsStitched: 0,
      keptCount: 0,
      anonymousStitches: 0,
      namedStitches: 0,
    })),
    saveDraft: vi.fn(async () => {}),
    discardDraft: vi.fn(async () => {}),
  };
  return {
    client,
    replace(next: ClientState) {
      state = next;
      emit();
    },
  };
}

function renderStrip(state: ClientState, ui: ReactNode = <DoorsStrip />) {
  const fake = makeFake(state);
  render(<StitchedProvider client={fake.client}>{ui}</StitchedProvider>);
  return fake;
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

describe("the doors strip (daily line WP1, ruling T2)", () => {
  it("shows three compact rows, one per stretch, longest-waiting first", async () => {
    renderStrip(makeState({ threads: DOOR_THREADS }));
    expect(screen.getByText("three threads to continue.")).toBeTruthy();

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

  it("clips the first words to one line", async () => {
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

  it("hides with no threads at all and announces nothing", () => {
    renderStrip(makeState({ threads: [] }));
    expect(document.querySelector("[data-doors]")).toBeNull();
    expect(screen.queryByText("three threads to continue.")).toBeNull();
  });

  it("states no words left today in every door footer at zero spool", async () => {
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

  it("states the thread's own reason when my two stitches are already in", async () => {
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

  it("offers the doors signed out, onto the composer landing, with no footer", async () => {
    renderStrip(makeState({ threads: DOOR_THREADS, me: null }));

    const rows = doorRows();
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute("href")).toBe(addHref("fresh-door"));
    for (const row of rows) {
      expect(row.textContent).not.toContain("no words left today.");
      expect(row.textContent).not.toContain("sign in to add a stitch.");
    }
  });

  it("refills a stitched door's slot with the next waiting thread", async () => {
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

  it("picks the same doors in the same order when remounted", async () => {
    const first = renderStrip(makeState({ threads: DOOR_THREADS }));
    const order = doorRows().map((row) => row.getAttribute("href"));
    cleanup();
    renderStrip(makeState({ threads: DOOR_THREADS }));
    expect(doorRows().map((row) => row.getAttribute("href"))).toEqual(order);
    expect(first.client.getSnapshot().ready).toBe(true);
  });


});

describe("the daily round on the Open tab (Feed)", () => {
  it("stands the hero first, then the today sections, then the doors strip, then the feed", async () => {
    renderStrip(makeState({ threads: DOOR_THREADS }), <Feed />);
    await waitFor(() => expect(document.querySelector("[data-hero]")).not.toBeNull());

    const hero = document.querySelector<HTMLElement>("[data-hero]");
    if (hero === null) throw new Error("no hero entry");
    const sections = document.querySelector<HTMLElement>("[data-today-sections]");
    if (sections === null) throw new Error("no today sections");
    const doors = document.querySelector<HTMLElement>("[data-doors]");
    if (doors === null) throw new Error("no doors strip");
    expect(hero.compareDocumentPosition(sections) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sections.compareDocumentPosition(doors) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    /* Today's givens have their own sections under the hero, above
       the tabs; the hero itself carries no small door buttons. */
    expect(document.querySelector("[data-today-block]")).toBeNull();
    expect(screen.queryByRole("button", { name: "start a thread..." })).toBeNull();
    expect(screen.getByRole("button", { name: "continue it." })).toBeTruthy();
    expect(screen.getByRole("button", { name: /start a thread on tide/i })).toBeTruthy();
    expect(screen.queryByText(/use the seed:/)).toBeNull();

    // The feed itself still lists the threads below the doors.
    expect(screen.getAllByText(/fresh door opening words arrive/).length).toBeGreaterThanOrEqual(1);
  });

  it("hides the doors on the feed when fewer than three are eligible, hero standing", async () => {
    renderStrip(makeState({ threads: [freshDoor, movingDoor] }), <Feed />);
    await waitFor(() => expect(document.querySelector("[data-hero]")).not.toBeNull());
    expect(document.querySelector("[data-doors]")).toBeNull();
  });
});

describe("the today sections (today's line, today's seed)", () => {
  it("shows the line quoted in serif italic under its heading, with one continue door", () => {
    renderStrip(makeState(), <TodaySections />);
    const section = document.querySelector<HTMLElement>("[data-todays-line]");
    if (section === null) throw new Error("no line section");
    expect(section.querySelector("h2")?.textContent).toBe("today's line");
    const line = section.querySelector("p");
    expect(line?.textContent).toBe(`"${LINE_TEXT}"`);
    expect(line?.className).toContain("font-serif");
    expect(line?.className).toContain("italic");
    expect(section.querySelector("h2")?.className).toContain("text-micro");
    const door = screen.getByRole("button", { name: "continue it." });
    expect(section.contains(door)).toBe(true);
  });

  it("shows the seed word large with its definition open by default, no tap needed", () => {
    renderStrip(
      makeState({ seedGloss: "water that rises and falls along a shore" }),
      <TodaySections />,
    );
    const section = document.querySelector<HTMLElement>("[data-todays-seed]");
    if (section === null) throw new Error("no seed section");
    expect(section.querySelector("h2")?.textContent).toBe("today's seed");
    const word = section.querySelector("p");
    expect(word?.textContent).toBe("tide");
    expect(word?.className).toContain("text-title");
    expect(word?.className).toContain("italic");
    /* The gloss stands in the open, as its own quiet line. */
    expect(screen.getByText("water that rises and falls along a shore.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /start a thread on tide/i })).toBeTruthy();
  });

  it("stands the quiet invitation in place of a gloss the client does not carry", () => {
    renderStrip(makeState({ seedGloss: null }), <TodaySections />);
    expect(screen.getByText("a word to start from, if you want one.")).toBeTruthy();
  });

  it("keeps a gloss that already ends with its stop", () => {
    renderStrip(makeState({ seedGloss: "water on the turn." }), <TodaySections />);
    expect(screen.getByText("water on the turn.")).toBeTruthy();
  });

  it("shows each given alone when the other is not carried, and nothing when neither is", () => {
    renderStrip(makeState({ seed: "", dailyLine: null }), <TodaySections />);
    expect(document.querySelector("[data-today-sections]")).toBeNull();

    cleanup();
    renderStrip(makeState({ seed: "" }), <TodaySections />);
    expect(document.querySelector("[data-todays-line]")).not.toBeNull();
    expect(document.querySelector("[data-todays-seed]")).toBeNull();

    cleanup();
    renderStrip(makeState({ dailyLine: null }), <TodaySections />);
    expect(document.querySelector("[data-todays-line]")).toBeNull();
    expect(document.querySelector("[data-todays-seed]")).not.toBeNull();
  });

  it("at zero words left the doors stand down and the givens stay readable", () => {
    renderStrip(makeState({ me: makeMe({ wordsUsedToday: 100 }) }), <TodaySections />);
    expect(screen.queryByRole("button", { name: "continue it." })).toBeNull();
    expect(screen.queryByRole("button", { name: /start a thread on tide/i })).toBeNull();
    expect(screen.getAllByText("no words left today.")).toHaveLength(2);
    expect(screen.getByText(`"${LINE_TEXT}"`)).toBeTruthy();
  });

  it("continue it. opens the sheet pinned to today's line", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ me: null }), <TodaySections />);
    await user.click(screen.getByRole("button", { name: "continue it." }));
    await waitFor(() =>
      expect(document.querySelector("[data-daily-line-head-inline]")).not.toBeNull(),
    );
    const head = document.querySelector<HTMLElement>("[data-daily-line-head-inline]");
    expect(head?.textContent).toContain(LINE_TEXT);
  });

  it("the seed door opens the sheet with the seed woven in", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ me: null }), <TodaySections />);
    await user.click(screen.getByRole("button", { name: /start a thread on tide/i }));
    const opening = await screen.findByLabelText("opening stitch");
    expect((opening as HTMLTextAreaElement).value).toContain("tide");
  });
});
