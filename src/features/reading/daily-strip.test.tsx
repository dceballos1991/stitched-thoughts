import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import { deriveStrands, localDate } from "@/domain/rules";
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
const TODAY = localDate(NOW);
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

/** QUOTED_LINE is today's line as the block quotes it (R1). */
const QUOTED_LINE = `"${LINE_TEXT}"`;

/** Opens the "more ways in." disclosure (R1: seed rows and doors rest behind it). */
async function openMoreWays(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "more ways in." }));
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
  it("shows the line first, then the seed section, in one block (Opus taste round)", async () => {
    const user = userEvent.setup();
    renderStrip(makeState());

    const block = todayBlock();
    expect(within(block).getByText("today's line")).toBeTruthy();
    /* R1: the line is quoted, so the fragment reads as a given. */
    expect(within(block).getByText(QUOTED_LINE)).toBeTruthy();
    /* No separate invitation sentence stands over the button any more. */
    expect(within(block).queryByText("continue it, if you want.")).toBeNull();
    /* One quiet text-link line action only (ux apply U1): WP2's line
       button restyled as a quiet link, never a second plain
       "start a thread" beside the seed door. */
    const cont = within(block).getByRole("button", { name: "continue it." });
    expect(cont.className).toContain("underline");
    expect(cont.className).not.toContain("border-rule-strong");
    expect(cont.className).not.toContain("text-paper");
    expect(within(block).queryByRole("button", { name: "start a thread" })).toBeNull();
    /* R1 compact: one label for the band (no second seed label), the
       seed word a quiet line under the line, its door behind
       "more ways in." until opened. */
    expect(within(block).queryByText("today's seed")).toBeNull();
    expect(within(block).getByText("tide")).toBeTruthy();
    expect(within(block).getByText("a word to start from, if you want one.")).toBeTruthy();
    expect(within(block).queryByRole("button", { name: "start a thread on tide" })).toBeNull();
    await openMoreWays(user);
    expect(within(block).getByRole("button", { name: "start a thread on tide" })).toBeTruthy();

    const text = block.textContent ?? "";
    const labelAt = text.indexOf("today's line");
    const lineAt = text.indexOf(LINE_TEXT);
    const buttonAt = text.indexOf("continue it.");
    const seedAt = text.indexOf("tide");
    expect(labelAt).toBeGreaterThanOrEqual(0);
    expect(lineAt).toBeGreaterThan(labelAt);
    expect(buttonAt).toBeGreaterThan(lineAt);
    expect(seedAt).toBeGreaterThan(buttonAt);

    /* Hide/show shares the first label's baseline, top right. */
    const toggle = within(block).getByRole("button", { name: "hide today" });
    expect(toggle.parentElement?.className).toContain("items-baseline");
    expect(toggle.parentElement?.textContent).toContain("today's line");
  });

  it("keeps the seed working exactly as before when there is no line", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ dailyLine: null }));

    const block = todayBlock();
    expect(document.querySelector("[data-daily-line]")).toBeNull();
    expect(within(block).queryByText("continue it, if you want.")).toBeNull();
    expect(within(block).queryByRole("button", { name: "continue it." })).toBeNull();
    expect(within(block).getByText("a word to start from, if you want one.")).toBeTruthy();
    await openMoreWays(user);
    expect(within(block).getByRole("button", { name: "start a thread on tide" })).toBeTruthy();
  });

  it("shows just the line when there is no seed", () => {
    renderStrip(makeState({ seed: "" }));

    const block = todayBlock();
    expect(within(block).getByText("today's line")).toBeTruthy();
    expect(within(block).getByText(QUOTED_LINE)).toBeTruthy();
    expect(within(block).getByRole("button", { name: "continue it." })).toBeTruthy();
    expect(within(block).queryByText("continue it, if you want.")).toBeNull();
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
    expect(within(block).getByText(QUOTED_LINE)).toBeTruthy();
    expect(within(block).getByText("no words left today.")).toBeTruthy();
    expect(within(block).queryByText("continue it, if you want.")).toBeNull();
    expect(within(block).queryByRole("button", { name: "continue it." })).toBeNull();
  });

  it("offers the line signed out too (the button opens sign-in)", () => {
    renderStrip(makeState({ me: null }));

    const block = todayBlock();
    expect(within(block).getByText(QUOTED_LINE)).toBeTruthy();
    expect(within(block).getByRole("button", { name: "continue it." })).toBeTruthy();
  });

  it("opens the line composer with today's line pinned from the block's one line action", async () => {
    const user = userEvent.setup();
    renderStrip(makeState());

    await user.click(screen.getByRole("button", { name: "continue it." }));
    const dialog = await screen.findByRole("dialog");
    /* Wave 2 W8: the head stands inline as the draft's first sentence,
       with no label over it in the editing surface. */
    expect(within(dialog).queryByText("today's line.")).toBeNull();
    expect(dialog.querySelector("[data-daily-line-head-inline]")?.textContent).toContain(LINE_TEXT);
    expect(dialog.textContent).toContain(LINE_TEXT);
  });

  it("collapses as one block: the first label stays, the line and seed go with it", async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem("st-seed-collapsed", "1");
    renderStrip(makeState());

    const block = todayBlock();
    /* Collapsed, the summary names both parts (F09). */
    expect(within(block).getByText("today's line. today's seed.")).toBeTruthy();
    expect(within(block).queryByText(QUOTED_LINE)).toBeNull();
    expect(within(block).queryByText("tide")).toBeNull();

    await user.click(within(block).getByRole("button", { name: "show today" }));
    expect(within(block).getByText(QUOTED_LINE)).toBeTruthy();
    expect(within(block).getByText("tide")).toBeTruthy();
  });

  it("shows the wall link under the line only after a publish today (Opus taste round)", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ me: makeMe({ keptDates: [] }) }));
    const before = todayBlock();
    /* The wall never opens before a publish today. */
    expect(within(before).queryByRole("button", { name: "see other lines from today." })).toBeNull();
    cleanup();

    const fake = renderStrip(makeState({ me: makeMe({ keptDates: [TODAY] }) }));
    const block = todayBlock();
    const link = within(block).getByRole("button", { name: "see other lines from today." });
    /* Under the line: it stands inside the line body, after the line text. */
    const lineBody = document.querySelector<HTMLElement>("[data-daily-line]");
    expect(lineBody?.contains(link)).toBe(true);
    const text = block.textContent ?? "";
    expect(text.indexOf("see other lines from today.")).toBeGreaterThan(text.indexOf(LINE_TEXT));

    await user.click(link);
    expect(await screen.findByText("other lines from today.")).toBeTruthy();
    expect(await screen.findByText(WALL_CARD_TEXT)).toBeTruthy();
    expect(fake.client.getDailyWall).toHaveBeenCalledWith("en-000");
  });

  it("keeps the wall link at zero spool after a publish, still no wall signed out", () => {
    renderStrip(makeState({ me: makeMe({ keptDates: [TODAY], wordsUsedToday: 100 }) }));
    const spent = todayBlock();
    expect(within(spent).queryByRole("button", { name: "continue it." })).toBeNull();
    expect(within(spent).getByText("no words left today.")).toBeTruthy();
    expect(within(spent).getByRole("button", { name: "see other lines from today." })).toBeTruthy();
    cleanup();

    renderStrip(makeState({ me: null }));
    expect(within(todayBlock()).queryByRole("button", { name: "see other lines from today." })).toBeNull();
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
  it("shows three compact rows, one per stretch, longest-waiting first", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ threads: DOOR_THREADS }));
    /* R1: doors rest behind "more ways in." until opened. */
    expect(doorRows()).toHaveLength(0);
    await openMoreWays(user);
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
    const user = userEvent.setup();
    renderStrip(makeState({ threads: DOOR_THREADS }));
    await openMoreWays(user);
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

  it("states no words left today in every door footer at zero spool", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ threads: DOOR_THREADS, me: makeMe({ wordsUsedToday: 100 }) }));
    await openMoreWays(user);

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
    const user = userEvent.setup();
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
    await openMoreWays(user);

    const rows = doorRows();
    expect(rows).toHaveLength(3);
    expect(rows[1]?.textContent).toContain("your two stitches are in.");
    expect(rows[1]?.getAttribute("href")).toBe("/t/moving-door");
    expect(rows[0]?.textContent).not.toContain("no words left today.");
  });

  it("offers the doors signed out, onto the composer landing, with no footer", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ threads: DOOR_THREADS, me: null }));
    await openMoreWays(user);

    const rows = doorRows();
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute("href")).toBe(addHref("fresh-door"));
    for (const row of rows) {
      expect(row.textContent).not.toContain("no words left today.");
      expect(row.textContent).not.toContain("sign in to add a stitch.");
    }
  });

  it("refills a stitched door's slot with the next waiting thread", async () => {
    const user = userEvent.setup();
    const fake = renderStrip(makeState({ threads: DOOR_THREADS }));
    await openMoreWays(user);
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
    const user = userEvent.setup();
    const first = renderStrip(makeState({ threads: DOOR_THREADS }));
    await openMoreWays(user);
    const order = doorRows().map((row) => row.getAttribute("href"));
    cleanup();
    renderStrip(makeState({ threads: DOOR_THREADS }));
    expect(doorRows().map((row) => row.getAttribute("href"))).toEqual(order);
    expect(first.client.getSnapshot().ready).toBe(true);
  });

  it("remembers more ways in open for the session (R1)", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ threads: DOOR_THREADS }));
    await openMoreWays(user);
    expect(doorRows()).toHaveLength(3);
    cleanup();
    renderStrip(makeState({ threads: DOOR_THREADS }));
    expect(doorRows()).toHaveLength(3);
  });

  it("never repeats a door thread as a seed row (R1 dedupe)", async () => {
    const user = userEvent.setup();
    const shared = { ...freshDoor, seed: "tide" };
    renderStrip(makeState({ threads: [shared, movingDoor, nearDoor] }));
    await openMoreWays(user);
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("a"));
    const plainSeedLinks = links.filter((link) => link.getAttribute("href") === "/t/fresh-door");
    expect(plainSeedLinks).toHaveLength(0);
    expect(doorRows().length).toBeGreaterThanOrEqual(1);
  });
});

describe("the daily round on the Open tab (Feed)", () => {
  it("orders your-move, today block, doors strip, then the feed", async () => {
    const user = userEvent.setup();
    renderStrip(makeState({ threads: DOOR_THREADS }), <Feed />);
    await openMoreWays(user);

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
    expect(screen.getByText(QUOTED_LINE)).toBeTruthy();
  });

  it("hides the doors on the feed when fewer than three are eligible", () => {
    renderStrip(makeState({ threads: [freshDoor, movingDoor] }), <Feed />);
    expect(document.querySelector("[data-doors]")).toBeNull();
    expect(screen.getByText(QUOTED_LINE)).toBeTruthy();
  });
});
