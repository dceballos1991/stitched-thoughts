import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { SignInDialog } from "@/features/me/sign-in-dialog";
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

function makeClient(
  initial: ClientState,
  options: {
    privateStats?: { days: { date: string; words: number; stitches: number; threadsOpened: number }[]; includesAnonymous: boolean };
    getPrivateStats?: () => Promise<{ days: { date: string; words: number; stitches: number; threadsOpened: number }[]; includesAnonymous: boolean }>;
  } = {},
) {
  // Plan 14b step 2: the shared fake harness over caller-held state
  // (was a hand-rolled client literal). getPrivateStats stays a test
  // override (empty, anonymous-included default) because these tests
  // assert exact yearly lines; toggleFollow/setReadLanguages wrap
  // as spies.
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
        options.privateStats ?? { days: [], includesAnonymous: true },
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

describe("KeptDays calendar", () => {
  const month = [
    { date: "2026-12-01", state: "kept" as const },
    { date: "2026-12-02", state: "frozen" as const },
    { date: "2026-12-03", state: "missed" as const },
    { date: "2026-12-04", state: "future" as const },
    { date: "2026-12-05", state: "kept" as const },
  ];

  function mark(container: HTMLElement, date: string): HTMLElement {
    // The mark span inside the day button carries the state classes.
    const found = container.querySelector(`span[data-date="${date}"]`);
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
    expect(frozen.className).toContain("border-ink");
    expect(frozen.className).not.toContain("border-ink-soft");
    expect(frozen.className).not.toContain("bg-ink");

    const missed = mark(container, "2026-12-03");
    expect(missed.className).toContain("h-px");
    expect(missed.className).toContain("bg-rule-strong");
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

  it("leaves days before the account existed blank (R3)", () => {
    const { container } = render(
      <KeptDays month={month} today="2026-12-05" fromDate="2026-12-03" />,
    );
    expect(container.querySelector('[data-date="2026-12-01"]')).toBeNull();
    expect(container.querySelector('[data-date="2026-12-02"]')).toBeNull();
    expect(container.querySelector('[data-date="2026-12-03"]')).not.toBeNull();
  });

  it("keeps the legend available behind its disclosure", async () => {
    const user = userEvent.setup();
    render(<KeptDays month={month} today="2026-12-05" />);
    const toggle = screen.getByRole("button", { name: "what the marks mean." });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/a dot is a kept day/)).toBeTruthy();
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/a dot is a kept day/)).toBeNull();
  });

  it("settles the tapped day's private record under the grid", async () => {
    const statsByDate = new Map([
      ["2026-12-01", { date: "2026-12-01", words: 12, stitches: 2, threadsOpened: 1 }],
    ]);
    render(<KeptDays month={month} today="2026-12-05" statsByDate={statsByDate} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /December 1, kept/ }));
    expect(
      await screen.findByText("December 1, kept: 12 words written · 2 stitches · 1 thread opened."),
    ).toBeTruthy();
  });

  it("settles a missed day on hover with nothing written", async () => {
    render(<KeptDays month={month} today="2026-12-05" />);
    const user = userEvent.setup();
    await user.hover(screen.getByRole("button", { name: /December 3, not kept/ }));
    expect(await screen.findByText("December 3: not kept. nothing written.")).toBeTruthy();
    await user.hover(screen.getByRole("button", { name: /December 2, frozen/ }));
    expect(await screen.findByText("December 2: frozen. nothing written.")).toBeTruthy();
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

  it("shows the pen name first and the quiet yearly line", async () => {
    const { client } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByRole("heading", { name: "late_ferry" })).toBeTruthy();
    /* R3: kept-days count only; no streak language anywhere. */
    expect(screen.getByText("10 kept days.")).toBeTruthy();
    expect(screen.queryByText(/in a row/)).toBeNull();
    expect(screen.getByText("2 freezes left this month.")).toBeTruthy();
    /* The legend stays available after the first kept day. */
    expect(screen.getByText(/a dot is a kept day/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "what the marks mean." })).toBeTruthy();
    /* W11: the quiet yearly totals from the private day record. */
    expect(
      await screen.findByText("this year: 0 words · 0 stitches · 0 threads opened · 10 kept days."),
    ).toBeTruthy();
  });

  it("shows no streak language for a fresh account and legends the grid", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: [], following: [], keeps: [] }) }),
    );
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByText("0 kept days.")).toBeTruthy();
    expect(
      await screen.findByText("this year: 0 words · 0 stitches · 0 threads opened · 0 kept days."),
    ).toBeTruthy();
    expect(screen.queryByText(/in a row/)).toBeNull();
    expect(
      screen.getByText(/a dot is a kept day\. a hollow ring is a freeze, a day quietly bridged\. a dash is a day not kept\./),
    ).toBeTruthy();
    /* Days before the account existed are never spoken as not kept. */
    expect(screen.getByText("December 2026: no kept days yet.")).toBeTruthy();
    expect(screen.queryByText(/December \d+, not kept/)).toBeNull();
  });

  it("uses the singular for a single kept day this year", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: dec([11]), following: [], keeps: [] }) }),
    );
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByText("1 kept day.")).toBeTruthy();
    expect(
      await screen.findByText("this year: 0 words · 0 stitches · 0 threads opened · 1 kept day."),
    ).toBeTruthy();
    expect(screen.queryByText(/in a row/)).toBeNull();
    expect(screen.getByText(/a dot is a kept day/)).toBeTruthy();
  });

  it("seals today when today is kept", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: dec([9, 10, 11]), following: [], keeps: [] }) }),
    );
    const { container } = render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    const today = container.querySelector('span[data-date="2026-12-11"]');
    expect(today?.className).toContain("bg-seal");
    expect(screen.getByText("3 kept days.")).toBeTruthy();
    expect(
      await screen.findByText("this year: 0 words · 0 stitches · 0 threads opened · 3 kept days."),
    ).toBeTruthy();
  });

  it("lists your threads and kept threads as cards", async () => {
    const { client } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    const yourThreads = screen.getByText("your threads").closest("section");
    const kept = screen.getByText("kept threads").closest("section");
    if (yourThreads === null || kept === null) {
      throw new Error("missing section");
    }
    expect(await within(yourThreads).findByTestId("thread-card")).toBeTruthy();
    expect(within(yourThreads).getByTestId("thread-card").textContent).toContain("Thread t1");
    await within(kept).findByTestId("thread-card");
    expect(within(kept).getByTestId("thread-card").textContent).toBe("t2");
    expect(screen.queryByText("Thread t3")).toBeNull();
  });

  it("links a followed pen name to its profile and unfollows from the following list", async () => {
    const { client, toggleFollow } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByRole("link", { name: "moth" }).getAttribute("href")).toBe("/w/moth");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "following" }));
    expect(toggleFollow).toHaveBeenCalledWith("moth");
    expect(screen.queryByRole("link", { name: "moth" })).toBeNull();
  });

  it("hand mark by the pen name: missing invites a first mark with a draw call, no redraw or remove", async () => {
    const { client } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    const section = screen.getByRole("heading", { name: "your hand" }).closest("section");
    if (section === null) throw new Error("missing your hand section");
    expect(within(section).getByText("your hand mark signs your stitches. draw one.")).toBeTruthy();
    expect(within(section).queryByRole("img")).toBeNull();
    expect(within(section).queryByRole("button", { name: "redraw" })).toBeNull();
    expect(within(section).queryByRole("button", { name: "remove" })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "draw your hand mark" }));
    expect(await screen.findByText("your hand mark")).toBeTruthy();
  });

  it("hand mark beside the pen name: specimen at note size with redraw and remove", async () => {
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
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    const img = screen.getByRole("img", { name: "late_ferry's hand mark" });
    expect(img.getAttribute("class")).toContain("w-22");
    expect(screen.getByText("your hand mark signs your stitches.")).toBeTruthy();
    expect(screen.queryByText(/draw one/)).toBeNull();
    /* The specimen sits in the pen-name heading row. */
    const heading = screen.getByRole("heading", { name: "late_ferry" });
    expect(heading.parentElement?.contains(img)).toBe(true);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "remove" }));
    expect(client.setHandMark).toHaveBeenCalledWith(null);
    expect(await screen.findByText("your hand mark is removed.")).toBeTruthy();

    // With the mark removed (the fake really removes it), the entry
    // point is now "draw your hand mark" — same dialog.
    await user.click(await screen.findByRole("button", { name: "draw your hand mark" }));
    expect(await screen.findByText("your hand mark")).toBeTruthy();
  });

  it("prompts a signed-out visitor to sign in", async () => {
    const { client } = makeClient(baseState({ me: null }));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByRole("heading", { name: "your page" })).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "sign in" }));
    expect(await screen.findByText("choose a pen name")).toBeTruthy();
  });

  it("shows this year's totals from the day record and settles a day's record on tap", async () => {
    const { client } = makeClient(baseState(), {
      privateStats: {
        includesAnonymous: true,
        days: [
          { date: "2025-12-31", words: 99, stitches: 9, threadsOpened: 3 },
          { date: "2026-01-05", words: 5, stitches: 1, threadsOpened: 1 },
          { date: "2026-12-10", words: 20, stitches: 2, threadsOpened: 1 },
        ],
      },
    });
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(
      await screen.findByText("this year: 25 words · 3 stitches · 2 threads opened · 10 kept days."),
    ).toBeTruthy();
    expect(client.getPrivateStats).toHaveBeenCalledTimes(1);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /December 10, kept/ }));
    expect(
      await screen.findByText("December 10, kept: 20 words written · 2 stitches · 1 thread opened."),
    ).toBeTruthy();
  });

  it("uses singulars in the yearly line", async () => {
    const { client } = makeClient(
      baseState({ me: makeMe({ keptDates: dec([11]), following: [], keeps: [] }) }),
      {
        privateStats: {
          includesAnonymous: true,
          days: [{ date: "2026-12-11", words: 1, stitches: 1, threadsOpened: 1 }],
        },
      },
    );
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(
      await screen.findByText("this year: 1 word · 1 stitch · 1 thread opened · 1 kept day."),
    ).toBeTruthy();
  });

  it("refetches the day record when my writing changes, without remounting (code#19)", async () => {
    const getPrivateStats = vi
      .fn()
      .mockResolvedValueOnce({
        includesAnonymous: true,
        days: [{ date: "2026-12-10", words: 1, stitches: 1, threadsOpened: 0 }],
      })
      .mockResolvedValue({
        includesAnonymous: true,
        days: [{ date: "2026-12-10", words: 2, stitches: 2, threadsOpened: 0 }],
      });
    const { client, toggleKeep } = makeClient(baseState(), { getPrivateStats });
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(
      await screen.findByText("this year: 1 word · 1 stitch · 0 threads opened · 10 kept days."),
    ).toBeTruthy();
    await act(async () => {
      await toggleKeep("t1");
    });
    expect(
      await screen.findByText("this year: 2 words · 2 stitches · 0 threads opened · 10 kept days."),
    ).toBeTruthy();
    expect(getPrivateStats).toHaveBeenCalledTimes(2);
  });

  it("shows a quiet line when the day record fails to load (code#19)", async () => {
    const getPrivateStats = vi.fn(async () => {
      throw new Error("down");
    });
    const { client } = makeClient(baseState(), { getPrivateStats });
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(
      await screen.findByText("your counts could not load. try again in a moment."),
    ).toBeTruthy();
    expect(screen.queryByText(/this year:/)).toBeNull();
  });

  it("lists threads with my anonymous stitches, newest anonymous stitch first", async () => {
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
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    const section = screen
      .getByText("your anonymous stitches — only you see these.")
      .closest("section");
    if (section === null) throw new Error("missing anonymous section");
    const cards = (await within(section).findAllByTestId("thread-card")).map(
      (card) => card.textContent,
    );
    expect(cards).toEqual(["t-anon-new", "t-anon-old"]);
  });

  it("shows a quiet empty line when there are no anonymous stitches", async () => {
    const { client } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    const section = screen
      .getByText("your anonymous stitches — only you see these.")
      .closest("section");
    if (section === null) throw new Error("missing anonymous section");
    expect(
      await within(section).findByText("you have no anonymous stitches yet."),
    ).toBeTruthy();
    expect(within(section).queryByTestId("thread-card")).toBeNull();
  });

  it("saves languages from the /me control, signed in", async () => {
    const state = baseState({ readLanguages: ["en"] });
    state.me = makeMe({
      keptDates: dec([1, 2, 3]),
      following: [],
      keeps: [],
      readLanguages: ["en"],
    });
    const { client, setReadLanguages } = makeClient(state);
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    /* The page nav carries the same words; the block is the
       #languages wrapper itself. */
    const block =
      screen
        .getAllByText("languages i read")
        .map((el) => el.parentElement)
        .find((el) => el?.id === "languages") ?? null;
    if (block === null) throw new Error("missing languages block");
    expect(block.id).toBe("languages");
    /* Collapsed by default: the selection rests as one line, the
       full list behind "change.". */
    expect(within(block).getByText("english.")).toBeTruthy();
    expect(within(block).queryByRole("checkbox", { name: "english" })).toBeNull();

    const user = userEvent.setup();
    await user.click(within(block).getByRole("button", { name: "change." }));
    expect(within(block).getByRole("checkbox", { name: "english" }).getAttribute("aria-checked")).toBe("true");
    await user.click(within(block).getByRole("checkbox", { name: "spanish" }));
    expect(setReadLanguages).toHaveBeenCalledWith(["en", "es"]);
    await user.click(within(block).getByRole("checkbox", { name: "all languages" }));
    expect(setReadLanguages).toHaveBeenLastCalledWith([]);
  });

  it("shows the languages control signed out behind its disclosure, and saves through the client", async () => {
    const { client, setReadLanguages } = makeClient(
      baseState({ me: null, readLanguages: ["en"] }),
    );
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    /* UXME-12: closed by default signed out; the disclosure opens it. */
    const toggle = screen.getByRole("button", { name: "languages i read" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox", { name: "french" })).toBeNull();
    const user = userEvent.setup();
    await user.click(toggle);
    const section = toggle.closest("section");
    if (section === null) throw new Error("missing signed-out languages section");
    await user.click(within(section).getByRole("checkbox", { name: "french" }));
    expect(setReadLanguages).toHaveBeenCalledWith(["en", "fr"]);
  });

  it("renders the known account before ready, without the shell (perf-nav P2)", () => {
    const { client } = makeClient(baseState({ ready: false }));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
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
    expect(screen.queryByRole("heading", { name: "your page" })).toBeNull();
  });

  it("never fetches a profile for the empty pen name while signed out (perf-nav waterfall)", async () => {
    const { client } = makeClient(baseState({ me: null }));
    const fetchProfilePage = vi.fn(client.fetchProfilePage.bind(client));
    client.fetchProfilePage = fetchProfilePage;
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(await screen.findByRole("heading", { name: "your page" })).toBeTruthy();
    expect(fetchProfilePage).not.toHaveBeenCalled();
  });

  it("paints kept threads from the snapshot while their fetch is still pending", async () => {
    const { client } = makeClient(baseState());
    client.fetchThread = () => new Promise<Thread | null>(() => {});
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    /* t2 is the kept thread (baseState keeps), already in the store. */
    expect(await screen.findByText("t2")).toBeTruthy();
    const keptHeading = screen.getByText("kept threads");
    const keptSection = keptHeading.closest("section");
    expect(keptSection?.querySelector('[data-shell="section"]')).toBeNull();
  });

  it("fetches anonymous threads in parallel with the day record, showing only blanks until it settles", async () => {
    const fetchMyAnonymousThreads = vi.fn(async () => [makeThread("t3", false)]);
    const { client } = makeClient(baseState(), {
      getPrivateStats: () => new Promise(() => {}),
    });
    client.fetchMyAnonymousThreads = fetchMyAnonymousThreads;
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <><SignInDialog open={false} onOpenChange={() => {}} /><MePage /></>
        </Toaster>
      </StitchedProvider>,
    );
    expect(await screen.findByRole("heading", { name: "late_ferry" })).toBeTruthy();
    await vi.waitFor(() => {
      expect(fetchMyAnonymousThreads).toHaveBeenCalled();
    });
    /* Stats never settled: no list, no re-auth prompt, just the blank. */
    expect(screen.queryByText("t3")).toBeNull();
    expect(screen.queryByText(/sign in again to see your anonymous stitches/)).toBeNull();
    const anonHeading = screen.getByText("your anonymous stitches — only you see these.");
    expect(anonHeading.closest("section")?.querySelector('[data-shell="section"]')).toBeTruthy();
  });
});
