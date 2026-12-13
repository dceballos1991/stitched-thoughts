import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { SignInDialog } from "@/features/me/sign-in-dialog";
import type { ClientState, Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { MePage } from "./profile";
import { RecordCalendar } from "./record-calendar";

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

function makeClient(
  initial: ClientState,
  options: {
    privateStats?: { days: { date: string; words: number; stitches: number; threadsOpened: number }[]; includesAnonymous: boolean; keptByReaders: number };
    getPrivateStats?: () => Promise<{ days: { date: string; words: number; stitches: number; threadsOpened: number }[]; includesAnonymous: boolean; keptByReaders: number }>;
  } = {},
) {
  // Plan 14b step 2: the shared fake harness over caller-held state.
  // getPrivateStats stays a test override (empty, anonymous-included
  // default); toggleFollow/setReadLanguages/setHandMark wrap as spies.
  const client = makeFakeStitchedClient(initial);
  const baseToggleFollow = client.toggleFollow;
  const toggleFollow = vi.fn(async (penName: string) => {
    await baseToggleFollow(penName);
  });
  client.toggleFollow = toggleFollow;
  const baseSetReadLanguages = client.setReadLanguages;
  const setReadLanguages = vi.fn(async (langs: string[]) => {
    await baseSetReadLanguages(langs);
  });
  client.setReadLanguages = setReadLanguages;
  client.getPrivateStats =
    options.getPrivateStats ??
    vi.fn(
      async () =>
        options.privateStats ?? { days: [], includesAnonymous: true, keptByReaders: 0 },
    );
  const baseSetHandMark = client.setHandMark;
  client.setHandMark = vi.fn(async (mark: Parameters<typeof baseSetHandMark>[0]) => {
    await baseSetHandMark(mark);
  });
  const baseToggleKeep = client.toggleKeep;
  const toggleKeep = vi.fn(async (threadId: string) => {
    await baseToggleKeep(threadId);
  });
  client.toggleKeep = toggleKeep;
  return { client, toggleFollow, setReadLanguages, toggleKeep };
}

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "late_ferry",
    keptDates: [],
    wordsUsedToday: 0,
    claimed: true,
    spoolByUnit: { word: 0, char: 0 },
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
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-12-10T09:00:00",
    knottedAt: null,
    keptByMe: false,
    stitches: [
      {
        id: `${id}-s1`,
        threadId: id,
        parentStitchId: null,
        hand: mine ? "mine" : "other",
        signature: "named",
        penName: mine ? "late_ferry" : "moth",
        isMine: mine,
        text: "The ferry was late again.",
        createdAt: "2026-12-10T09:00:00",
      },
    ],
    strands: [{ endStitchId: `${id}-s1`, length: 1, knotted: false }],
  };
}

function dec(days: number[]): string[] {
  return days.map((day) => `2026-12-${String(day).padStart(2, "0")}`);
}

function renderMe(client: ReturnType<typeof makeClient>["client"]) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <>
          <SignInDialog open={false} onOpenChange={() => {}} />
          <MePage />
        </>
      </Toaster>
    </StitchedProvider>,
  );
}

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

describe("RecordCalendar", () => {
  const keptDates = ["2026-12-01", "2026-12-05"];

  function mark(container: HTMLElement, date: string): HTMLElement {
    const found = container.querySelector(`span[data-date="${date}"]`);
    if (found === null) {
      throw new Error(`no mark for ${date}`);
    }
    return found as HTMLElement;
  }

  function renderCalendar(
    overrides: {
      keptDates?: string[];
      fromDate?: string;
      restDaysLeft?: number;
      statsByDate?: Map<string, { date: string; words: number; stitches: number; threadsOpened: number }>;
    } = {},
  ) {
    return render(
      <RecordCalendar
        keptDates={overrides.keptDates ?? keptDates}
        today="2026-12-05"
        fromDate={overrides.fromDate ?? "2026-12-01"}
        restDaysLeft={overrides.restDaysLeft ?? 2}
        statsByDate={overrides.statsByDate}
      />,
    );
  }

  it("draws each state as its own mark, numbers only on today and the selected day", () => {
    const { container } = renderCalendar();
    const kept = mark(container, "2026-12-01");
    expect(kept.className).toContain("bg-ink");
    expect(kept.className).not.toContain("bg-seal");
    expect(kept.className).toContain("rounded-full");

    const bridged = mark(container, "2026-12-02");
    expect(bridged.getAttribute("data-state")).toBe("bridged");
    expect(bridged.className).toContain("border-ink");
    expect(bridged.className).not.toContain("bg-ink");

    const missed = mark(container, "2026-12-04");
    expect(missed.className).toContain("h-px");
    expect(missed.className).toContain("bg-rule-strong");
    expect(missed.className).not.toContain("rounded-full");

    const future = mark(container, "2026-12-06");
    expect(future.className).toContain("size-1");
    expect(future.className).toContain("rounded-full");
    expect(future.className).not.toContain("bg-seal");
    expect(future.className).not.toContain("border");

    // Day numbers show only on today and the selected day: an
    // unselected day's number sits invisible over its mark, while
    // today's (the settled default) stands visible.
    const dayOne = screen.getByRole("button", { name: /december 1, kept/ });
    expect(dayOne.querySelector('span[aria-hidden="true"]')?.className).toContain("invisible");
    const todayButton = screen.getByRole("button", { name: /december 5, kept/ });
    expect(todayButton.querySelector('span[aria-hidden="true"]')?.className).not.toContain("invisible");
  });

  it("marks a kept today with the seal", () => {
    const { container } = renderCalendar();
    expect(mark(container, "2026-12-05").className).toContain("bg-seal");
    expect(mark(container, "2026-12-01").className).not.toContain("bg-seal");
  });

  it("gives the grid a text equivalent for every accountable day", () => {
    renderCalendar();
    expect(screen.getByText("december 1, kept")).toBeTruthy();
    expect(screen.getByText("december 2, rested")).toBeTruthy();
    expect(screen.getByText("december 4, not kept")).toBeTruthy();
    expect(screen.queryByText("december 6, future")).toBeNull();
    expect(screen.getByText("december 2026: 2 kept, 2 rested, 1 not kept.")).toBeTruthy();
  });

  it("heads the grid with weekday letters and shows the rest line in the panel area", () => {
    renderCalendar();
    expect(screen.getByText("w")).toBeTruthy();
    expect(screen.getByText("f")).toBeTruthy();
    const sheet = screen.getByTestId("record-sheet");
    /* No card container and no month strip: the sheet is bare. */
    expect(sheet.className).not.toContain("border");
    expect(sheet.className).not.toContain("bg-paper-raised");
    expect(screen.queryByText(/touch a month to read it/)).toBeNull();
    expect(within(sheet).getByText("2 rest days left this month.")).toBeTruthy();
  });

  it("leaves days before the account existed blank (R3)", () => {
    const { container } = renderCalendar({
      keptDates: ["2026-12-03", "2026-12-05"],
      fromDate: "2026-12-03",
    });
    expect(container.querySelector('[data-date="2026-12-01"]')).toBeNull();
    expect(container.querySelector('[data-date="2026-12-02"]')).toBeNull();
    expect(container.querySelector('[data-date="2026-12-03"]')).not.toBeNull();
    expect(screen.queryByRole("button", { name: /december 1/ })).toBeNull();
  });

  it("stands the vertical legend open, with rested spelled out and no freeze words", () => {
    renderCalendar();
    const legend = screen.getByTestId("record-legend");
    expect(within(legend).getByText("kept.")).toBeTruthy();
    expect(within(legend).getByText("you wrote that day.")).toBeTruthy();
    expect(within(legend).getByText("today, kept.")).toBeTruthy();
    expect(within(legend).getByText("the seal marks today.")).toBeTruthy();
    expect(within(legend).getByText("rested.")).toBeTruthy();
    expect(within(legend).getByText("a rest day covered it.")).toBeTruthy();
    expect(within(legend).getByText("not kept.")).toBeTruthy();
    expect(within(legend).getByText("nothing written.")).toBeTruthy();
    expect(within(legend).getByText("still to come.")).toBeTruthy();
    expect(within(legend).getByText("the day is ahead.")).toBeTruthy();
    expect(within(legend).queryByText(/two rest days a month/)).toBeNull();
    expect(legend.textContent).not.toContain("frozen");
    expect(legend.textContent).not.toContain("freeze");
    expect(screen.queryByRole("button", { name: "what the marks mean." })).toBeNull();
  });

  it("settles the tapped day's private record in the day panel", async () => {
    const statsByDate = new Map([
      ["2026-12-01", { date: "2026-12-01", words: 12, stitches: 2, threadsOpened: 1 }],
      // Seeded on a rested day on purpose: the state must lead, so
      // the panel never reads a rested day as kept.
      ["2026-12-02", { date: "2026-12-02", words: 9, stitches: 1, threadsOpened: 1 }],
    ]);
    renderCalendar({ statsByDate });
    const user = userEvent.setup();
    const panel = screen.getByTestId("day-panel");
    await user.click(screen.getByRole("button", { name: /december 1, kept/ }));
    expect(within(panel).getByText("december 1, kept.")).toBeTruthy();
    expect(within(panel).getByText("12 words written · 2 stitches · 1 thread opened.")).toBeTruthy();

    await user.hover(screen.getByRole("button", { name: /december 2, rested/ }));
    expect(within(panel).getByText("december 2, rested.")).toBeTruthy();
    expect(within(panel).getByText("a rest day covered it.")).toBeTruthy();
    expect(panel.textContent).not.toContain("9 words");
  });

  it("settles a missed day on hover with nothing written", async () => {
    renderCalendar();
    const user = userEvent.setup();
    const panel = screen.getByTestId("day-panel");
    await user.hover(screen.getByRole("button", { name: /december 4, not kept/ }));
    expect(within(panel).getByText("december 4, not kept.")).toBeTruthy();
    expect(within(panel).getByText("nothing written that day.")).toBeTruthy();
  });

  it("moves months by arrows, swipe and keys, bounded at the first kept month", async () => {
    renderCalendar({
      keptDates: ["2026-11-30", "2026-12-01", "2026-12-05"],
      fromDate: "2026-11-30",
    });
    const user = userEvent.setup();
    expect(screen.getByRole("button", { name: "previous month." }).hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("button", { name: "next month." }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "previous month." }));
    expect(screen.getByRole("heading", { name: "november 2026" })).toBeTruthy();
    const panel = screen.getByTestId("day-panel");
    expect(within(panel).getByText("november 30, kept.")).toBeTruthy();
    expect(within(panel).getByText("you wrote that day.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "previous month." }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "next month." }).hasAttribute("disabled")).toBe(false);

    /* Swipe left on the grid turns to the next month. */
    const track = screen.getByTestId("record-track");
    fireEvent.pointerDown(track, { pointerId: 1, clientX: 200, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 110, pointerType: "touch" });
    fireEvent.pointerUp(track, { pointerId: 1, clientX: 100, pointerType: "touch" });
    expect(screen.getByRole("heading", { name: "december 2026" })).toBeTruthy();

    /* Arrow keys turn months while a day holds focus. */
    await user.click(screen.getByRole("button", { name: /december 1, kept/ }));
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("heading", { name: "november 2026" })).toBeTruthy();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("heading", { name: "december 2026" })).toBeTruthy();
  });
});

describe("MePage", () => {
  it("shows identity, the record and worded counts, with no jump links", async () => {
    const { client } = makeClient(baseState());
    renderMe(client);
    expect(screen.getByRole("heading", { name: "late_ferry" })).toBeTruthy();
    expect(screen.getByText("10 kept days.")).toBeTruthy();
    /* R3: kept-days count only; no streak language anywhere. */
    expect(screen.queryByText(/in a row/)).toBeNull();
    expect(screen.getByText("2 rest days left this month.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "kept days" })).toBeNull();
    expect(screen.queryByRole("link", { name: "your hand" })).toBeNull();
    expect(screen.queryByRole("link", { name: "languages i read" })).toBeNull();
    /* The legend stands open under the grid. */
    const legend = screen.getByTestId("record-legend");
    expect(within(legend).getByText("rested.")).toBeTruthy();
    /* Zero yearly parts hide: only kept days this year. */
    expect(await screen.findByText("this year: 10 kept days.")).toBeTruthy();
  });

  it("invites a note for readers when none is kept, and saves one inline", async () => {
    const { client } = makeClient(baseState());
    renderMe(client);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "a note for your readers." }));
    const editor = screen.getByLabelText("your note");
    await user.type(editor, "quiet pieces, mostly.");
    await user.click(screen.getByRole("button", { name: "save" }));
    expect(await screen.findByText("quiet pieces, mostly.")).toBeTruthy();
    expect(screen.queryByLabelText("your note")).toBeNull();
    expect(screen.getByRole("button", { name: "edit" })).toBeTruthy();
  });

  it("shows a kept note under the pen name and esc cancels an edit", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ profileNote: "night pieces, tenderly.", keptDates: dec([1]) }) }),
    );
    renderMe(client);
    const user = userEvent.setup();
    expect(screen.getByText("night pieces, tenderly.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "edit" }));
    const editor = screen.getByLabelText("your note");
    await user.clear(editor);
    await user.type(editor, "something else entirely.");
    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("your note")).toBeNull();
    expect(screen.getByText("night pieces, tenderly.")).toBeTruthy();
  });

  it("shows quiet empty states and the today panel for a fresh account", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: [], following: [], keeps: [] }) }),
    );
    renderMe(client);
    expect(screen.getByText("no days kept yet.")).toBeTruthy();
    expect(screen.getByText("one stitch today keeps the day.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "start a thread." }).getAttribute("href")).toBe("/");
    const panel = screen.getByTestId("day-panel");
    expect(within(panel).getByText("december 11, today.")).toBeTruthy();
    expect(within(panel).getByText("nothing written yet — one stitch keeps the day.")).toBeTruthy();
    /* An all-zero year prints no yearly line. (Wait for the day
       record to settle via the anonymous empty line.) */
    await screen.findByText("no anonymous stitches yet.");
    expect(screen.queryByText(/this year:/)).toBeNull();
    expect(screen.queryByText(/in a row/)).toBeNull();
    /* Days before the account existed are never spoken as not kept. */
    expect(screen.queryByText(/december \d+, not kept/)).toBeNull();
  });

  it("uses the singular for a single kept day", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: dec([11]), following: [], keeps: [] }) }),
    );
    renderMe(client);
    expect(screen.getByText("1 kept day.")).toBeTruthy();
    expect(await screen.findByText("this year: 1 kept day.")).toBeTruthy();
    expect(screen.queryByText(/in a row/)).toBeNull();
  });

  it("seals today when today is kept", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: dec([9, 10, 11]), following: [], keeps: [] }) }),
    );
    const { container } = renderMe(client);
    const today = container.querySelector('span[data-date="2026-12-11"]');
    expect(today?.className).toContain("bg-seal");
    expect(screen.getByText("3 kept days.")).toBeTruthy();
    expect(await screen.findByText("this year: 3 kept days.")).toBeTruthy();
  });

  it("lists named and kept threads as compact rows with worded counts", async () => {
    const { client } = makeClient(baseState());
    renderMe(client);
    const writing = screen.getByText("your writing.").closest("section");
    const kept = screen.getByText("kept threads.").closest("section");
    if (writing === null || kept === null) {
      throw new Error("missing section");
    }
    const named = await within(writing).findByRole("link", { name: /Thread t1/ });
    expect(named.getAttribute("href")).toBe("/t/t1");
    expect(within(writing).getByText("1 named thread")).toBeTruthy();
    const keptRow = await within(kept).findByRole("link", { name: /Thread t2/ });
    expect(keptRow.getAttribute("href")).toBe("/t/t2");
    expect(within(kept).getByText("1 thread kept")).toBeTruthy();
    expect(screen.queryByText("Thread t3")).toBeNull();
  });

  it("links a followed pen name to its profile and unfollows from the following list", async () => {
    const { client, toggleFollow } = makeClient(baseState());
    renderMe(client);
    expect(screen.getByRole("link", { name: "moth" }).getAttribute("href")).toBe("/w/moth");
    expect(screen.getByText("1 pen name")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "following" }));
    expect(toggleFollow).toHaveBeenCalledWith("moth");
    expect(screen.queryByRole("link", { name: "moth" })).toBeNull();
  });

  it("puts the hand-mark invitation first when no mark is drawn", async () => {
    const { client } = makeClient(baseState());
    renderMe(client);
    expect(screen.getByText("10 kept days.")).toBeTruthy();
    expect(screen.queryByRole("img", { name: "late_ferry's hand mark" })).toBeNull();
    expect(screen.queryByRole("button", { name: "redraw your hand mark" })).toBeNull();
    /* The one invitation, at the top under the pen name. */
    const heading = screen.getByRole("heading", { name: "late_ferry" });
    const header = heading.closest("header");
    if (header === null) throw new Error("missing header");
    expect(within(header).getByText("sign your page. draw your hand mark.")).toBeTruthy();
    expect(screen.getAllByText("sign your page. draw your hand mark.")).toHaveLength(1);
    expect(screen.queryByText("your hand mark signs your named stitches.")).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "draw it." }));
    expect(await screen.findByText("your hand mark")).toBeTruthy();
  });

  it("shows the kept-by count near the top, and omits it at zero", async () => {
    const { client } = makeClient(baseState(), {
      privateStats: { days: [], includesAnonymous: true, keptByReaders: 14 },
    });
    renderMe(client);
    expect(await screen.findByText("kept by 14 readers.")).toBeTruthy();
    const heading = screen.getByRole("heading", { name: "late_ferry" });
    expect(heading.closest("header")?.textContent).toContain("kept by 14 readers.");
    /* Pen names never ride along with the count. */
    expect(heading.closest("header")?.textContent).not.toContain("moth");
  });

  it("uses the singular for one reader and hides the line at zero", async () => {
    const one = makeClient(baseState(), {
      privateStats: { days: [], includesAnonymous: true, keptByReaders: 1 },
    });
    const first = renderMe(one.client);
    expect(await screen.findByText("kept by 1 reader.")).toBeTruthy();
    first.unmount();
    const zero = makeClient(baseState());
    renderMe(zero.client);
    await screen.findByText("this year: 10 kept days.");
    expect(screen.queryByText(/kept by \d+ readers?\./)).toBeNull();
  });

  it("shows the drawn hand beside the name and taps through to the pad", async () => {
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
    renderMe(client);
    const img = screen.getByRole("img", { name: "late_ferry's hand mark" });
    expect(img.getAttribute("class")).toContain("w-22");
    expect(screen.queryByText("draw it.")).toBeNull();
    expect(screen.queryByTestId("hand-mark-invitation")).toBeNull();
    expect(screen.queryByText("sign your page. draw your hand mark.")).toBeNull();
    /* The specimen sits in the pen-name row, tap to redraw. */
    const heading = screen.getByRole("heading", { name: "late_ferry" });
    expect(heading.parentElement?.contains(img)).toBe(true);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "redraw your hand mark" }));
    expect(await screen.findByText("your hand mark")).toBeTruthy();
  });

  it("prompts a signed-out visitor to sign in", async () => {
    const { client } = makeClient(baseState({ me: null }));
    renderMe(client);
    expect(screen.getByRole("heading", { name: "your page." })).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "sign in" }));
    expect(await screen.findByText("choose a pen name")).toBeTruthy();
  });

  it("shows this year's totals and settles a day's record on tap", async () => {
    const { client } = makeClient(baseState(), {
      privateStats: {
        includesAnonymous: true,
        keptByReaders: 0,
        days: [
          { date: "2025-12-31", words: 99, stitches: 9, threadsOpened: 3 },
          { date: "2026-01-05", words: 5, stitches: 1, threadsOpened: 1 },
          { date: "2026-12-10", words: 20, stitches: 2, threadsOpened: 1 },
        ],
      },
    });
    renderMe(client);
    expect(
      await screen.findByText("this year: 25 words · 3 stitches · 2 threads opened · 10 kept days."),
    ).toBeTruthy();
    expect(client.getPrivateStats).toHaveBeenCalledTimes(1);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /december 10, kept/ }));
    const panel = screen.getByTestId("day-panel");
    expect(within(panel).getByText("december 10, kept.")).toBeTruthy();
    expect(within(panel).getByText("20 words written · 2 stitches · 1 thread opened.")).toBeTruthy();
  });

  it("uses singulars in the yearly line", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: dec([11]), following: [], keeps: [] }) }),
      {
        privateStats: {
          includesAnonymous: true,
          keptByReaders: 0,
          days: [{ date: "2026-12-11", words: 1, stitches: 1, threadsOpened: 1 }],
        },
      },
    );
    renderMe(client);
    expect(
      await screen.findByText("this year: 1 word · 1 stitch · 1 thread opened · 1 kept day."),
    ).toBeTruthy();
  });

  it("refetches the day record when my writing changes, without remounting (code#19)", async () => {
    const getPrivateStats = vi
      .fn()
      .mockResolvedValueOnce({
        includesAnonymous: true,
        keptByReaders: 0,
        days: [{ date: "2026-12-10", words: 1, stitches: 1, threadsOpened: 0 }],
      })
      .mockResolvedValue({
        includesAnonymous: true,
        keptByReaders: 0,
        days: [{ date: "2026-12-10", words: 2, stitches: 2, threadsOpened: 0 }],
      });
    const { client, toggleKeep } = makeClient(baseState(), { getPrivateStats });
    renderMe(client);
    expect(
      await screen.findByText("this year: 1 word · 1 stitch · 10 kept days."),
    ).toBeTruthy();
    await act(async () => {
      await toggleKeep("t1");
    });
    expect(
      await screen.findByText("this year: 2 words · 2 stitches · 10 kept days."),
    ).toBeTruthy();
    expect(getPrivateStats).toHaveBeenCalledTimes(2);
  });

  it("shows a quiet line when the day record fails to load (code#19)", async () => {
    const getPrivateStats = vi.fn(async () => {
      throw new Error("down");
    });
    const { client } = makeClient(baseState(), { getPrivateStats });
    renderMe(client);
    expect(
      await screen.findByText("your counts could not load. try again in a moment."),
    ).toBeTruthy();
    expect(screen.queryByText(/this year:/)).toBeNull();
  });

  it("lists anonymous stitches newest first under only-you-see-these", async () => {
    const olderAnon = makeThread("t-anon-old", true);
    olderAnon.stitches = [
      {
        id: "t-anon-old-s1",
        threadId: "t-anon-old",
        parentStitchId: null,
        hand: "mine",
        signature: "anonymous",
        penName: null,
        isMine: true,
        text: "An older quiet stitch.",
        createdAt: "2026-12-08T09:00:00",
      },
    ];
    const newerAnon = makeThread("t-anon-new", true);
    newerAnon.stitches = [
      {
        id: "t-anon-new-s1",
        threadId: "t-anon-new",
        parentStitchId: null,
        hand: "other",
        signature: "named",
        penName: "moth",
        isMine: false,
        text: "Moth opened this one.",
        createdAt: "2026-12-09T09:00:00",
      },
      {
        id: "t-anon-new-s2",
        threadId: "t-anon-new",
        parentStitchId: "t-anon-new-s1",
        hand: "mine",
        signature: "anonymous",
        penName: null,
        isMine: true,
        text: "A newer quiet stitch.",
        createdAt: "2026-12-10T09:00:00",
      },
    ];
    newerAnon.strands = [{ endStitchId: "t-anon-new-s2", length: 2, knotted: false }];
    const namedOnly = makeThread("t-named", true);
    const state = baseState({ threads: [olderAnon, namedOnly, newerAnon] });
    const { client } = makeClient(state);
    renderMe(client);
    const writing = screen.getByText("your writing.").closest("section");
    if (writing === null) throw new Error("missing writing section");
    expect(within(writing).getByText("anonymous stitches.")).toBeTruthy();
    expect(within(writing).getByText("only you see these.")).toBeTruthy();
    const hrefs = (await within(writing).findAllByRole("link"))
      .map((link) => link.getAttribute("href"))
      .filter((href) => href?.includes("anon") === true);
    expect(hrefs).toEqual(["/t/t-anon-new", "/t/t-anon-old"]);
  });

  it("shows a quiet empty line when there are no anonymous stitches", async () => {
    const { client } = makeClient(baseState());
    renderMe(client);
    const writing = screen.getByText("your writing.").closest("section");
    if (writing === null) throw new Error("missing writing section");
    expect(
      await within(writing).findByText("no anonymous stitches yet."),
    ).toBeTruthy();
  });

  it("asks for a fresh sign-in when recent auth is absent, hiding the list", async () => {
    const { client } = makeClient(baseState(), {
      privateStats: { days: [], includesAnonymous: false, keptByReaders: 0 },
    });
    renderMe(client);
    expect(
      await screen.findByText("sign in again to see your anonymous stitches."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "sign in again" })).toBeTruthy();
  });

  it("renders the known account before ready, without the shell (perf-nav P2)", () => {
    const { client } = makeClient(baseState({ ready: false }));
    renderMe(client);
    expect(screen.getByRole("heading", { name: "late_ferry" })).toBeTruthy();
    expect(document.querySelector('[data-shell="me"]')).toBeNull();
  });

  it("stands in the me shell while no account is known yet", () => {
    const { client } = makeClient(baseState({ ready: false, me: null }));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    expect(document.querySelector('[data-shell="me"]')).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "your page." })).toBeNull();
  });

  it("never fetches a profile for the empty pen name while signed out (perf-nav waterfall)", async () => {
    const { client } = makeClient(baseState({ me: null }));
    const fetchProfilePage = vi.fn(client.fetchProfilePage.bind(client));
    client.fetchProfilePage = fetchProfilePage;
    renderMe(client);
    expect(await screen.findByRole("heading", { name: "your page." })).toBeTruthy();
    expect(fetchProfilePage).not.toHaveBeenCalled();
  });

  it("paints kept threads from the snapshot while their fetch is still pending", async () => {
    const { client } = makeClient(baseState());
    client.fetchThread = () => new Promise<Thread | null>(() => {});
    renderMe(client);
    /* t2 is the kept thread (baseState keeps), already in the store. */
    expect(await screen.findByText("Thread t2")).toBeTruthy();
    const keptHeading = screen.getByText("kept threads.");
    const keptSection = keptHeading.closest("section");
    expect(keptSection?.querySelector('[data-shell="section"]')).toBeNull();
  });

  it("fetches anonymous threads in parallel with the day record, showing only blanks until it settles", async () => {
    const fetchMyAnonymousThreads = vi.fn(async () => [makeThread("t3", false)]);
    const { client } = makeClient(baseState(), {
      getPrivateStats: () => new Promise(() => {}),
    });
    client.fetchMyAnonymousThreads = fetchMyAnonymousThreads;
    renderMe(client);
    expect(await screen.findByRole("heading", { name: "late_ferry" })).toBeTruthy();
    await vi.waitFor(() => {
      expect(fetchMyAnonymousThreads).toHaveBeenCalled();
    });
    /* Stats never settled: no list, no re-auth prompt, just the blank. */
    expect(screen.queryByText("Thread t3")).toBeNull();
    expect(screen.queryByText(/sign in again to see your anonymous stitches/)).toBeNull();
    const anonHeading = screen.getByText("anonymous stitches.");
    const subsection = anonHeading.parentElement?.parentElement;
    expect(subsection?.querySelector('[data-shell="section"]')).toBeTruthy();
  });
});
