import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedError } from "@/data/errors";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState, HandMark, Me, Stitch, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { Toaster } from "@/ui";
import { Feed } from "./feed";
import { ThreadView } from "./thread-view";

/*
 * The people and share packages are built in parallel against stubs; these
 * doubles exercise this package's usage (props and placement) without
 * depending on their internals. FollowButton mirrors its contract: hidden
 * signed out or for me, toggles via the client.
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
            // the double only records the call; failures are the real package's concern
          }
        },
      },
      following ? "Following" : "Follow",
    );
  }
  return {
    PenNameLink: ({ penName, className }: { penName: string; className?: string }) =>
      React.createElement(
        "a",
        { href: `/w/${encodeURIComponent(penName)}`, className },
        penName,
      ),
    FollowButton: MockFollowButton,
  };
});

vi.mock("@/features/share", async () => {
  const React = await import("react");
  return {
    ShareButton: ({
      thread,
      hideTrigger,
      open,
    }: {
      thread: Thread;
      hideTrigger?: boolean;
      open?: boolean;
    }) =>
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
        {
          type: "button",
          "aria-label": `share stitch ${stitch.id}`,
          onClick: () => onOpenChange?.(true),
        },
        "share this stitch",
      ),
  };
});

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = "2026-12-11T12:00:00.000Z";

function hoursAgo(hours: number): string {
  return new Date(Date.parse(NOW) - hours * 3_600_000).toISOString();
}

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "open-1",
    parentStitchId: null,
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
  const base: Thread = {
    form: "story",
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

const seedOpeningWords = Array.from({ length: 20 }, (_, i) => `word${i + 1}`).join(" ");
const seedThread = makeThread({
  id: "seed-1",
  seed: "tide",
  stitches: [
    makeStitch({ id: "sd1", threadId: "seed-1", text: seedOpeningWords }),
    makeStitch({ id: "sd2", threadId: "seed-1", hand: "hand-2", text: "A second hand on the seed." }),
  ],
});

const inviteThread = makeThread({
  id: "invite-1",
  title: "Invite me in",
  stitches: [
    makeStitch({
      id: "i1",
      threadId: "invite-1",
      isMine: true,
      signature: "named",
      penName: "wren",
      text: "I opened this thread quietly.",
    }),
    makeStitch({
      id: "i2",
      threadId: "invite-1",
      hand: "hand-2",
      signature: "named",
      penName: "moth light",
      text: "A second voice joins.",
    }),
    makeStitch({
      id: "i3",
      threadId: "invite-1",
      hand: "hand-3",
      text: "A third voice, unsigned.",
    }),
  ],
});

const writersThread = makeThread({
  id: "writers-1",
  stitches: [
    makeStitch({
      id: "w1",
      threadId: "writers-1",
      hand: "hand-7",
      signature: "named",
      penName: "heron",
      text: "Heron writes here.",
    }),
    makeStitch({
      id: "w2",
      threadId: "writers-1",
      hand: "hand-8",
      signature: "named",
      penName: "pale finch",
      text: "Pale finch writes next.",
    }),
  ],
});

function makeMe(partial: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "wren",
    keptDates: [],
    wordsUsedToday: 10,
    claimed: true,
    spoolByUnit: { word: 10, char: 0 },
    lastSignature: null,
    following: ["moth light"],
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
    threads: [openThread, knottedThread, longThread, followingThread],
    notifications: [],
    seed: "tide",
    now: NOW,
    readLanguages: [],
    ...partial,
  };
}

/**
 * Plan 14b step 2: the shared fake harness over caller-held state
 * (was a hand-rolled client literal). Methods these tests assert on
 * wrap the harness behaviour in vi.fn spies; mutations still land
 * in the harness state and emit to subscribers.
 */
function makeFakeClient(initial: ClientState) {
  const client = makeFakeStitchedClient(initial);
  const wrap = <Args extends unknown[], R>(
    fn: (...args: Args) => Promise<R>,
  ) => vi.fn(async (...args: Args): Promise<R> => fn(...args));
  client.markThreadRead = wrap(client.markThreadRead!);
  const baseOpenThread = client.openThread;
  client.openThread = vi.fn(async (input: Parameters<typeof baseOpenThread>[0]) => {
    await baseOpenThread(input).catch(() => undefined);
    return openThread;
  });
  client.knot = wrap(client.knot);
  client.toggleKeep = wrap(client.toggleKeep);
  client.toggleFollow = wrap(client.toggleFollow);
  client.block = wrap(client.block);
  client.report = wrap(client.report);
  client.invite = wrap(client.invite);
  const discardDraft = client.discardDraft;
  client.discardDraft = wrap(
    async (key: { kind: "stitch"; threadId: string } | { kind: "new-thread" }) => {
      await discardDraft?.(key);
    },
  );
  return client;
}

function seedRows(): HTMLElement[] {
  return screen
    .queryAllByRole("link", { name: /word1 word2/ })
    .filter((link) => link.getAttribute("href") === "/t/seed-1") as HTMLElement[];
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
  nav.push.mockClear();
  try {
    window.sessionStorage.clear();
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
  // jsdom has no Popover API, which the sheet components present with. Show and hide by display instead.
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
  // jsdom has no Web Animations API, which the drawer sheet animates with.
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

describe("Feed tabs", () => {
  it("switches between open, knotted and following threads", async () => {
    const user = userEvent.setup();
    renderWith(makeState(), <Feed />);

    expect(await screen.findByText("The tide was turning")).toBeTruthy();
    expect(screen.queryByText("A finished thing")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "knotted" }));
    expect(await screen.findByText("A finished thing")).toBeTruthy();
    expect(screen.queryByText("The tide was turning")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "following" }));
    expect(await screen.findByText("Written by moth light")).toBeTruthy();
    expect(screen.queryByText("A finished thing")).toBeNull();
  });

  it("shows a quiet intro above the tabs when signed out", () => {
    renderWith(makeState({ me: null }), <Feed />);
    expect(screen.getByText("a few words a day.")).toBeTruthy();
    expect(screen.getByText("continue a stranger’s thread.")).toBeTruthy();
    expect(screen.getByText("threads can split into strands.")).toBeTruthy();
  });

  it("shows the start-a-thread prompt at the top of the Open tab", () => {
    renderWith(makeState(), <Feed />);
    expect(screen.getByRole("button", { name: "start a thread..." })).toBeTruthy();
  });

  it("shows the start-a-thread prompt signed out too (it opens sign-in)", () => {
    renderWith(makeState({ me: null }), <Feed />);
    expect(screen.getByRole("button", { name: "start a thread..." })).toBeTruthy();
  });

  it("hides the Following tab when signed out", () => {
    renderWith(makeState({ me: null }), <Feed />);
    expect(screen.queryByRole("tab", { name: "following" })).toBeNull();
    expect(screen.getByRole("tab", { name: "open" })).toBeTruthy();
  });

  it("renders nothing before the client is ready", () => {
    renderWith(makeState({ ready: false, me: null }), <Feed />);
    expect(screen.queryByRole("tab", { name: "open" })).toBeNull();
    expect(screen.queryByText("a few words a day.")).toBeNull();
  });

  it("at zero words left, the open empty state names the spool instead of offering a thread", async () => {
    renderWith(
      makeState({ me: makeMe({ wordsUsedToday: 100 }), threads: [] }),
      <Feed />,
    );
    expect(await screen.findByText("nothing open right now. no words left today.")).toBeTruthy();
    expect(screen.queryByText(/Start a thread/)).toBeNull();
  });

  it("shows plain empty states", async () => {
    const user = userEvent.setup();
    renderWith(makeState({ me: makeMe({ following: [] }), threads: [] }), <Feed />);

    expect(await screen.findByText("nothing open right now. start a thread.")).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "following" }));
    expect(
      await screen.findByText(/follow a pen name from a stitch note to see their threads here\./),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "search writers." }).getAttribute("href")).toBe("/search");
  });
});

describe("the seed strip", () => {
  it("shows today's seed, its explanation, and compact seed rows on the Open tab", async () => {
    const user = userEvent.setup();
    renderWith(makeState({ threads: [seedThread, openThread] }), <Feed />);

    expect(screen.getByText("today's seed")).toBeTruthy();
    expect(screen.getByText("tide")).toBeTruthy();
    expect(screen.getByText("a word to start from, if you want one.")).toBeTruthy();
    /* R1: seed rows rest behind "more ways in." until opened. */
    expect(seedRows()).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "more ways in." }));

    const row = seedRows()[0];
    expect(row.getAttribute("href")).toBe("/t/seed-1");
    expect(row.textContent).toContain("word12...");
    expect(row.textContent).toContain("2 hands");
    expect(row.textContent).not.toContain("word13");
  });

  it("aligns the seed start door to the text edge and keeps the seed word a 44px touch target", async () => {
    const user = userEvent.setup();
    renderWith(
      makeState({ threads: [seedThread], seedGloss: "white frost on grass" }),
      <Feed />,
    );
    await user.click(screen.getByRole("button", { name: "more ways in." }));
    const door = screen.getByRole("button", { name: "start a thread on tide" });
    expect(door.parentElement?.className).toContain("-ml-4");
    const seedWord = screen.getByRole("button", { name: "the seed tide, show its meaning" });
    expect(seedWord.className).toContain("pointer-coarse:min-h-11");
  });

  it("starts a thread on the seed with the word inserted, and publishes with useSeed", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState({ threads: [seedThread] }), <Feed />);

    await user.click(screen.getByRole("button", { name: "more ways in." }));
    await user.click(screen.getByRole("button", { name: "start a thread on tide" }));
    const dialog = await screen.findByRole("dialog", { hidden: true });
    expect(within(dialog).getByRole("button", { name: "use seed", hidden: true })).toBeTruthy();
    const box = within(dialog).getByPlaceholderText("begin the thread...") as HTMLTextAreaElement;
    expect(box.value).toBe("tide");
    box.setSelectionRange(box.value.length, box.value.length);

    await user.type(box, " from the shore");
    await user.click(within(dialog).getByRole("button", { name: "open thread", hidden: true }));

    expect(client.openThread).toHaveBeenCalledWith(
      expect.objectContaining({ text: "tide from the shore", useSeed: true }),
    );
    expect(nav.push).toHaveBeenCalledWith("/t/open-1");
  });

  it("hides the seed door at zero words left, but keeps the strip itself", () => {
    renderWith(
      makeState({ me: makeMe({ wordsUsedToday: 100 }), threads: [seedThread] }),
      <Feed />,
    );
    expect(screen.getByText("today's seed")).toBeTruthy();
    expect(screen.getByText("tide")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "start a thread on tide" })).toBeNull();
  });

  it("collapses to the seed word and remembers it for the session", async () => {
    const user = userEvent.setup();
    const state = makeState({ threads: [seedThread, openThread] });
    renderWith(state, <Feed />);

    await user.click(screen.getByRole("button", { name: "more ways in." }));
    await waitFor(() => expect(seedRows()).toHaveLength(1));
    const hide = screen.getByRole("button", { name: "hide today's seed" });
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    await user.click(hide);

    expect(seedRows()).toHaveLength(0);
    expect(screen.queryByText("a word to start from, if you want one.")).toBeNull();
    expect(screen.queryByRole("button", { name: "start a thread on tide" })).toBeNull();
    expect(screen.getByText("tide")).toBeTruthy();
    expect(screen.getByRole("button", { name: "show today's seed" }).getAttribute("aria-expanded")).toBe("false");

    cleanup();
    renderWith(state, <Feed />);
    await waitFor(() =>
      expect(seedRows()).toHaveLength(0),
    );
    expect(screen.getByRole("button", { name: "show today's seed" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "show today's seed" }));
    expect(seedRows()).toHaveLength(1);
  });

  it("shows the seed word in a seed thread's card footer, and not otherwise", () => {
    renderWith(makeState(), <ThreadView thread={seedThread} variant="card" />);
    expect(screen.getByText("seed: tide")).toBeTruthy();
    cleanup();
    renderWith(makeState(), <ThreadView thread={openThread} variant="card" />);
    expect(screen.queryByText("seed: tide")).toBeNull();
  });

  it("tapping the seed word shows its one-line gloss, and again hides it", async () => {
    const user = userEvent.setup();
    renderWith(makeState({ threads: [seedThread], seedGloss: "the rise and fall of the sea" }), <Feed />);

    await user.click(screen.getByRole("button", { name: /the seed tide, show its meaning/ }));
    expect(await screen.findByText("tide — the rise and fall of the sea.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /the seed tide, hide its meaning/ }));
    expect(screen.queryByText("tide — the rise and fall of the sea.")).toBeNull();
  });
});

describe("a draft line on the feed", () => {
  it("shows one quiet line while a stitch draft waits in a thread", async () => {
    renderWith(
      makeState({
        drafts: [
          { kind: "stitch", threadId: "open-1", text: "unfinished", signature: null, updatedAt: NOW },
        ],
      }),
      <Feed />,
    );

    const line = await screen.findByText("your draft is in The tide was turning.");
    expect(line.getAttribute("href")).toBe("/t/open-1");
  });

  it("shows nothing for a new-thread draft (no resting line)", () => {
    renderWith(
      makeState({
        drafts: [
          {
            kind: "new-thread",
            form: "fragment",
            title: "",
            text: "opening",
            signature: null,
            updatedAt: NOW,
          },
        ],
      }),
      <Feed />,
    );

    expect(screen.queryByText(/a draft is resting/)).toBeNull();
    expect(screen.queryByText(/not yet opened/)).toBeNull();
    expect(screen.queryByText(/your draft is in/)).toBeNull();
  });

  it("shows nothing when no draft rests", () => {
    renderWith(makeState(), <Feed />);

    expect(screen.queryByText(/your draft is in/)).toBeNull();
  });

  it("ends the line cleanly when the opening words trail off mid-sentence", async () => {
    const trailingThread = makeThread({
      id: "trailing-1",
      stitches: [
        makeStitch({
          id: "tr1",
          threadId: "trailing-1",
          text: "one two three four five six, seven eight nine",
        }),
      ],
    });
    renderWith(
      makeState({
        threads: [trailingThread],
        drafts: [
          { kind: "stitch", threadId: "trailing-1", text: "unfinished", signature: null, updatedAt: NOW },
        ],
      }),
      <Feed />,
    );

    expect(await screen.findByText("your draft is in one two three four five six.")).toBeTruthy();
  });

  it("code#3: a draft on a knotted thread says it can no longer be added and offers clear", async () => {
    const user = userEvent.setup();
    const client = renderWith(
      makeState({
        drafts: [
          { kind: "stitch", threadId: "knotted-1", text: "unfinished", signature: null, updatedAt: NOW },
        ],
      }),
      <Feed />,
    );

    expect(await screen.findByText("A finished thing: it can no longer be added.")).toBeTruthy();
    expect(screen.queryByText("your draft is in A finished thing.")).toBeNull();

    await user.click(screen.getByRole("button", { name: "clear." }));
    expect(client.discardDraft).toHaveBeenCalledWith({ kind: "stitch", threadId: "knotted-1" });
    await waitFor(() => expect(screen.queryByText(/can no longer be added/)).toBeNull());
  });

  it("code#3: a draft on a full thread says it can no longer be added and offers clear", async () => {
    const fullThread = makeThread({
      id: "full-1",
      title: "No room left",
      stitches: Array.from({ length: 8 }, (_, i) =>
        makeStitch({ id: `f${i}`, threadId: "full-1", hand: `hand-f${i}` }),
      ),
    });
    renderWith(
      makeState({
        threads: [fullThread],
        drafts: [
          { kind: "stitch", threadId: "full-1", text: "unfinished", signature: null, updatedAt: NOW },
        ],
      }),
      <Feed />,
    );

    expect(await screen.findByText("No room left: it can no longer be added.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "clear." })).toBeTruthy();
  });

  it("code#3: a stitch draft whose thread is gone is stranded, with no resting line", async () => {
    renderWith(
      makeState({
        drafts: [
          { kind: "stitch", threadId: "gone-1", text: "unfinished", signature: null, updatedAt: NOW },
        ],
      }),
      <Feed />,
    );

    expect(await screen.findByText("it can no longer be added.")).toBeTruthy();
    expect(screen.queryByText(/a draft is resting/)).toBeNull();
    expect(screen.getByRole("button", { name: "clear." })).toBeTruthy();
  });
});

describe("ThreadView card", () => {
  const fortyWords = (prefix: string) =>
    Array.from({ length: 40 }, (_, i) => `${prefix}${i + 1}`).join(" ");
  const manyStitchThread = makeThread({
    id: "card-long-1",
    title: "A long one",
    stitches: [
      makeStitch({ id: "c1", threadId: "card-long-1", text: fortyWords("a") }),
      makeStitch({ id: "c2", threadId: "card-long-1", hand: "hand-2", text: fortyWords("b") }),
      makeStitch({ id: "c3", threadId: "card-long-1", hand: "hand-3", text: fortyWords("c") }),
    ],
  });

  it("cuts at whole stitches and counts what is left out", () => {
    renderWith(makeState(), <ThreadView thread={manyStitchThread} variant="card" />);

    const whole = screen.getByRole("link", {
      name: "read all 3 stitches.",
    });
    expect(whole.getAttribute("href")).toBe("/t/card-long-1");

    const add = screen.getByRole("link", { name: "add a stitch to A long one" });
    expect(add.getAttribute("href")).toContain("/t/card-long-1");
    expect(add.getAttribute("href")).toContain("add");

    const text = document.body.textContent ?? "";
    expect(text).toContain("b40");
    expect(text).not.toContain("c1 c2 c3");
  });

  it("links to the whole thread when the card shows it all", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="card" />);
    const whole = screen.getByRole("link", { name: "read the whole thread" });
    expect(whole.getAttribute("href")).toBe("/t/open-1");
    expect(screen.getByRole("link", { name: "add a stitch to The tide was turning" })).toBeTruthy();
  });

  it("offers no add-a-stitch door when this hand wrote last, and says why", () => {
    const mineLast = makeThread({
      id: "mine-last",
      title: "Mine last",
      stitches: [
        makeStitch({ id: "ml1", threadId: "mine-last", text: "A stranger opens." }),
        makeStitch({ id: "ml2", threadId: "mine-last", hand: "hand-me", isMine: true, text: "I answered." }),
      ],
    });
    renderWith(makeState(), <ThreadView thread={mineLast} variant="card" />);
    expect(screen.queryByRole("link", { name: /add a stitch to Mine last/ })).toBeNull();
    expect(screen.getByText("you wrote last — wait for another hand.")).toBeTruthy();
  });

  it("offers no door when both of this hand's stitches are in, and says why", () => {
    const maxed = makeThread({
      id: "maxed",
      title: "Maxed out",
      stitches: [
        makeStitch({ id: "mx1", threadId: "maxed", hand: "hand-me", isMine: true, text: "My first." }),
        makeStitch({ id: "mx2", threadId: "maxed", hand: "hand-2", text: "Another hand." }),
        makeStitch({ id: "mx3", threadId: "maxed", hand: "hand-me", isMine: true, text: "My second." }),
        makeStitch({ id: "mx4", threadId: "maxed", hand: "hand-3", text: "And another." }),
      ],
    });
    renderWith(makeState(), <ThreadView thread={maxed} variant="card" />);
    expect(screen.queryByRole("link", { name: /add a stitch to Maxed out/ })).toBeNull();
    expect(screen.getByText("your two stitches are in.")).toBeTruthy();
  });

  it("offers no door at zero words left, and leaves the reason to the header", () => {
    renderWith(
      makeState({ me: makeMe({ wordsUsedToday: 100 }) }),
      <ThreadView thread={openThread} variant="card" />,
    );
    expect(screen.queryByRole("link", { name: /add a stitch to The tide was turning/ })).toBeNull();
    expect(screen.queryByText("no words left today — back tomorrow.")).toBeNull();
  });

  it("keeps the door for signed-out readers (the thread page asks for a pen name)", () => {
    renderWith(makeState({ me: null }), <ThreadView thread={openThread} variant="card" />);
    expect(screen.getByRole("link", { name: /add a stitch to The tide was turning/ })).toBeTruthy();
    expect(screen.queryByText("sign in to add a stitch.")).toBeNull();
  });

  it("offers no door on a knotted card", () => {
    renderWith(makeState(), <ThreadView thread={knottedThread} variant="card" />);
    expect(screen.queryByRole("link", { name: /add a stitch/ })).toBeNull();
  });

  it("has no visible title line when untitled (sr-only h2, seo-c Q10); the footer action links into the thread", () => {
    renderWith(makeState(), <ThreadView thread={longThread} variant="card" />);
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading.getAttribute("class")).toContain("sr-only");
    expect(heading.textContent).toContain("w1 w2 w3");
    const whole = screen.getByRole("link", { name: /^(read all \d+ stitches\.|read the whole thread)$/ });
    expect(whole.getAttribute("href")).toBe("/t/long-1");
    expect(screen.getByText(/w100 w101/)).toBeTruthy();
  });

  it("toasts mapped copy (never the error message) when keep fails", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={openThread} variant="card" />);
    (client.toggleKeep as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("raw client prose"));
    await user.click(screen.getByRole("button", { name: "keep The tide was turning" }));
    expect(await screen.findByText("something went wrong. try again.")).toBeTruthy();
    expect(screen.queryByText("raw client prose")).toBeNull();
  });

  it("toggles keep for a signed-in reader, and hides it signed out", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={openThread} variant="card" />);

    const keep = screen.getByRole("button", { name: "keep The tide was turning" });
    expect(keep.getAttribute("aria-pressed")).toBe("false");
    await user.click(keep);
    expect(client.toggleKeep).toHaveBeenCalledWith("open-1");
    await waitFor(() => expect(keep.getAttribute("aria-pressed")).toBe("true"));
  });

  it("fills only the bookmark icon when kept, never the button", () => {
    renderWith(makeState({ me: makeMe({ keeps: ["open-1"] }) }), <ThreadView thread={openThread} variant="card" />);

    const keep = screen.getByRole("button", { name: "kept" });
    expect(keep.getAttribute("aria-pressed")).toBe("true");
    expect(keep.className).not.toContain("data-pressed:bg-ink");
    expect(keep.className).not.toContain("data-pressed:border-ink");
    const glyph = keep.querySelector("svg");
    expect(glyph?.getAttribute("fill")).toBe("currentColor");
  });

  it("hides keep when signed out", () => {
    renderWith(makeState({ me: null }), <ThreadView thread={openThread} variant="card" />);
    expect(screen.queryByRole("button", { name: /^(keep|kept)/ })).toBeNull();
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
  });

  it("hides the note while a sheet opens from it, so it never floats behind the sheet (flows#6)", async () => {
    const user = userEvent.setup();
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);
    const note = document.querySelector("[data-stitch-note]") as HTMLElement;
    expect(note.className).not.toContain("hidden");

    await user.click(within(note).getByRole("button", { name: "share stitch s2" }));
    expect(note.className).toContain("hidden");
  });

  it("settles the reveal when a read-back view opens (flows#6)", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);
    expect(document.querySelector("[data-stitch-note]")).toBeTruthy();

    act(() => {
      window.dispatchEvent(new Event("st-readback-open"));
    });
    expect(document.querySelector("[data-stitch-note]")).toBeNull();
  });

  it("bylines own stitches as you, as <pen name> / you, as anonymous", () => {
    const mine = makeThread({
      id: "mine-byline",
      title: "Mine",
      stitches: [
        makeStitch({ id: "mb1", threadId: "mine-byline", isMine: true, signature: "named", penName: "wren", text: "My named words." }),
        makeStitch({ id: "mb2", threadId: "mine-byline", hand: "hand-2", isMine: true, text: "My anonymous words." }),
      ],
    });
    renderWith(makeState(), <ThreadView thread={mine} variant="full" />);

    const named = screen.getByRole("button", { name: "stitch 1 of 2 by you, as wren" });
    fireEvent.focusIn(named);
    expect(screen.getByText("you, as wren")).toBeTruthy();

    const anon = screen.getByRole("button", { name: "stitch 2 of 2 by you, as anonymous" });
    fireEvent.focusIn(anon);
    expect(screen.getByText("you, as anonymous")).toBeTruthy();
  });

  it("links a named byline to its profile and leaves an anonymous byline plain", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);
    const link = screen.getByRole("link", { name: "moth light" });
    expect(link.getAttribute("href")).toBe("/w/moth%20light");

    const anonKnot = screen.getByRole("button", { name: "stitch 1 of 3 by anonymous" });
    fireEvent.focusIn(anonKnot);
    const note = document.querySelector("[data-stitch-note]") as HTMLElement;
    expect(within(note).getByText("anonymous")).toBeTruthy();
  });

  it("hides the follow control signed out", () => {
    renderWith(makeState({ me: null }), <ThreadView thread={openThread} variant="full" />);
    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);
    expect(screen.queryByRole("button", { name: "Follow" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Following" })).toBeNull();
  });

  it("hides a blocked hand's stitches, renumbers the rest, and says so quietly", () => {
    renderWith(
      makeState({
        me: makeMe({ blockedHands: [{ threadId: "open-1", hand: "hand-2" }] }),
      }),
      <ThreadView thread={openThread} variant="full" />,
    );

    expect(screen.queryByText(/cold water take our shoes/)).toBeNull();
    expect(screen.getByText("1 stitch hidden")).toBeTruthy();
    const renumbered = screen.getByRole("button", {
      name: "stitch 2 of 2 by anonymous",
    });
    expect(renumbered).toBeTruthy();
  });

  it("ends an open seam in a dashed tail and a knotted seam in a closing knot", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    expect(document.querySelector('[data-seam-ending="open"]')).toBeTruthy();
  });

  it("ends a knotted thread's seam in a closing knot", () => {
    renderWith(makeState(), <ThreadView thread={knottedThread} variant="full" />);
    expect(document.querySelector('[data-seam-ending="knotted"]')).toBeTruthy();
  });

  it("draws each stitch knot as a solid disc with a paper spiral and halo", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = document.querySelector('[data-knot="1"] svg[data-knot-mark="stitch"]');
    expect(knot).toBeTruthy();
    expect(knot?.querySelector("circle.fill-current")).toBeTruthy();
    expect(knot?.querySelector("path.stroke-paper")).toBeTruthy();
    expect(knot?.querySelectorAll("circle.stroke-paper")).toHaveLength(1);
  });

  it("ends a knotted seam with a filled closing dot on a short tie", () => {
    renderWith(makeState(), <ThreadView thread={knottedThread} variant="full" />);

    const closing = document.querySelector('[data-seam-ending="knotted"] svg[data-knot-mark="closing"]');
    expect(closing).toBeTruthy();
    expect(closing?.querySelectorAll("ellipse")).toHaveLength(0);
    expect(closing?.querySelector("circle.fill-current")).toBeTruthy();
    expect(closing?.querySelector("path.stroke-current")).toBeTruthy();
  });

  it("hugs the knot focus ring to the disc instead of the hit area", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 1 of 3 by anonymous" });
    expect(knot.className).toContain("focus-visible:outline-none");
    const mark = knot.querySelector('svg[data-knot-mark="stitch"]');
    expect(mark?.getAttribute("class")).toContain("group-focus-visible:-outline-offset-4");
  });

  it("ignores a synthetic touch mouseenter, switches on a text tap, re-tapping settles", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    const knot2 = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    const article2 = knot2.closest("article");
    expect(article2).toBeTruthy();

    fireEvent.pointerEnter(article2 as HTMLElement, { pointerType: "touch" });
    expect(screen.queryByText(/stitch 2 of 3/)).toBeNull();

    fireEvent.pointerEnter(article2 as HTMLElement, { pointerType: "mouse" });
    expect(screen.getByText(/stitch 2 of 3/)).toBeTruthy();

    const texts = document.querySelectorAll("[data-stitch-text]");
    fireEvent.pointerUp(texts[0] as HTMLElement, { pointerType: "touch" });
    expect(screen.getByText(/stitch 1 of 3/)).toBeTruthy();

    fireEvent.pointerUp(texts[1] as HTMLElement, { pointerType: "touch" });
    expect(screen.getByText(/stitch 2 of 3/)).toBeTruthy();

    fireEvent.click(knot2);
    expect(screen.queryByText(/stitch 2 of 3/)).toBeNull();
  });

  it("centres the stitch on pin so the below-stitch note opens in view", () => {
    const centred = vi.fn();
    Element.prototype.scrollIntoView = centred as typeof Element.prototype.scrollIntoView;
    try {
      renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
      fireEvent.click(screen.getByRole("button", { name: "stitch 2 of 3 by moth light" }));
      expect(screen.getByText(/stitch 2 of 3/)).toBeTruthy();
      expect(centred).toHaveBeenCalledTimes(1);
      expect(centred).toHaveBeenCalledWith({ block: "center" });
    } finally {
      Element.prototype.scrollIntoView = () => {};
    }
  });

  it("re-arms the reveal on the next pointer move after Report", async () => {
    const user = userEvent.setup();
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    const article = knot.closest("article") as HTMLElement;
    fireEvent.focusIn(knot);

    await user.click(screen.getByRole("button", { name: "report" }));
    expect(screen.queryByRole("button", { name: "block" })).toBeNull();

    fireEvent.pointerMove(article, { pointerType: "mouse" });
    expect(screen.getByRole("button", { name: "block" })).toBeTruthy();
  });

  it("lets Tab leave a knot whose note has no focusable content (signed out)", async () => {
    const user = userEvent.setup();
    renderWith(makeState({ me: null }), <ThreadView thread={openThread} variant="full" />);
    const last = screen.getByRole("button", { name: "stitch 3 of 3 by anonymous" });
    last.focus();
    fireEvent.focusIn(last);
    await user.tab();
    expect(document.activeElement).not.toBe(last);
  });

  it("names an anonymous stitch anonymous", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 1 of 3 by anonymous" });
    fireEvent.focusIn(knot);

    const note = document.querySelector("[data-stitch-note]") as HTMLElement;
    expect(within(note).getByText("anonymous")).toBeTruthy();
  });

  it("settles back on Escape", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 1 of 3 by anonymous" });
    fireEvent.focusIn(knot);
    const note = document.querySelector("[data-stitch-note]") as HTMLElement;
    expect(within(note).getByText("anonymous")).toBeTruthy();

    fireEvent.keyDown(knot, { key: "Escape" });

    expect(document.querySelector("[data-stitch-note]")).toBeNull();
    expect(document.querySelector("[data-active]")).toBeNull();
  });

  it("reports and blocks from the note, with a quiet toast", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);

    await user.click(screen.getByRole("button", { name: "report" }));
    expect(client.report).toHaveBeenCalledWith("s2");
    expect(await screen.findByText("reported.")).toBeTruthy();
  });

  it("says already reported when the client refuses a repeat report", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    client.report = vi.fn(async () => {
      throw new StitchedError("not-allowed", "already reported");
    });

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);

    await user.click(screen.getByRole("button", { name: "report" }));
    expect(await screen.findByText("already reported.")).toBeTruthy();
  });

  it("folds long blank-line runs in a poem stitch on render, storing text untouched", () => {
    const text = `first line${"\n".repeat(29)}second line`;
    const poem = makeThread({
      id: "poem-1",
      form: "poem",
      stitches: [makeStitch({ id: "p1", threadId: "poem-1", text })],
    });
    renderWith(makeState(), <ThreadView thread={poem} variant="full" />);
    const rendered = document.querySelector("[data-stitch-text] p");
    expect(rendered?.textContent).toBe("first line\n\nsecond line");
    expect(poem.stitches[0]?.text).toBe(text);
  });

  it("wraps a mega-word stitch instead of stretching the page", () => {
    const text = "a".repeat(1500);
    const thread = makeThread({
      id: "mega-1",
      stitches: [makeStitch({ id: "m1", threadId: "mega-1", text })],
    });
    renderWith(makeState(), <ThreadView thread={thread} variant="full" />);
    const rendered = document.querySelector("[data-stitch-text] p");
    expect(rendered?.className).toContain("wrap-anywhere");
    expect(rendered?.textContent).toBe(text);
  });

  it("blocks the hand from the note", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);

    await user.click(screen.getByRole("button", { name: "block" }));
    expect(client.block).toHaveBeenCalledWith({ threadId: "open-1", hand: "hand-2" });
    expect(await screen.findByText("blocked. you won't see this hand.")).toBeTruthy();
    expect(await screen.findByText("1 stitch hidden")).toBeTruthy();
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

describe("inviting a writer", () => {
  function renderInviteThread(me: Me | null) {
    return renderWith(
      makeState({
        me,
        threads: [inviteThread, writersThread],
      }),
      <ThreadView thread={inviteThread} variant="full" />,
    );
  }

  it("lists followed writers first, labelled, filters, and invites with a quiet toast", async () => {
    const user = userEvent.setup();
    const client = renderInviteThread(makeMe({ following: ["moth light", "heron"] }));

    await user.click(screen.getByRole("button", { name: "invite a writer" }));
    const dialog = await screen.findByRole("dialog", { hidden: true });
    expect(within(dialog).getByText("invite a writer")).toBeTruthy();

    const candidates = within(dialog).getAllByRole("button", {
      name: /^(heron \(following\)|moth light \(following\)|pale finch)$/,
      hidden: true,
    });
    expect(candidates.map((button) => button.getAttribute("aria-label"))).toEqual([
      "heron (following)",
      "moth light (following)",
      "pale finch",
    ]);
    expect((candidates[0] as HTMLElement).textContent).toContain("following");
    expect((candidates[2] as HTMLElement).textContent).not.toContain("following");

    const filter = within(dialog).getByPlaceholderText("filter pen names");
    await user.type(filter, "FIN");
    expect(within(dialog).getByRole("button", { name: "pale finch", hidden: true })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "heron (following)", hidden: true })).toBeNull();
    await user.clear(filter);

    await user.click(within(dialog).getByRole("button", { name: "heron (following)", hidden: true }));
    expect(client.invite).toHaveBeenCalledWith({ threadId: "invite-1", penName: "heron" });
    expect(await screen.findByText("invited heron.")).toBeTruthy();
    await waitFor(() => expect(document.body.contains(dialog)).toBe(false));
  });

  it("shows one recent line by each writer as a taster", async () => {
    const user = userEvent.setup();
    renderInviteThread(makeMe({ following: ["moth light", "heron"] }));

    await user.click(screen.getByRole("button", { name: "invite a writer" }));
    const dialog = await screen.findByRole("dialog", { hidden: true });
    expect(within(dialog).getByText("Heron writes here.")).toBeTruthy();
    expect(within(dialog).getByText("Pale finch writes next.")).toBeTruthy();
    expect(within(dialog).getByText("A second voice joins.")).toBeTruthy();
  });

  it("marks an already-invited writer and disables the repeat", async () => {
    const user = userEvent.setup();
    renderWith(
      makeState({
        me: makeMe({ following: ["moth light", "heron"] }),
        threads: [inviteThread, writersThread],
        sentInvites: [{ threadId: "invite-1", penName: "heron" }],
      }),
      <ThreadView thread={inviteThread} variant="full" />,
    );

    await user.click(screen.getByRole("button", { name: "invite a writer" }));
    const dialog = await screen.findByRole("dialog", { hidden: true });
    const invitedRow = within(dialog).getByRole("button", { name: "heron (invited)", hidden: true }) as HTMLButtonElement;
    expect(invitedRow.disabled).toBe(true);
    expect(invitedRow.textContent).toContain("invited");
    const mothRow = within(dialog).getByRole("button", { name: "moth light (following)", hidden: true }) as HTMLButtonElement;
    expect(mothRow.disabled).toBe(false);
  });

  it("puts invite a writer beside follow in a named stitch's note", async () => {
    const user = userEvent.setup();
    renderInviteThread(makeMe({ following: [] }));

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    knot.focus();
    const note = await screen.findByRole("group", { hidden: true });
    // Two "invite a writer" doors exist on the page (note + footer); the note's is inside the group.
    expect(within(note).getByRole("button", { name: "invite a writer" })).toBeTruthy();

    await user.click(within(note).getByRole("button", { name: "invite a writer" }));
    const dialog = await screen.findByRole("dialog", { hidden: true });
    expect(within(dialog).getByRole("button", { name: "moth light", hidden: true })).toBeTruthy();
    expect(within(dialog).getByText("A second voice joins.")).toBeTruthy();
  });

  it("maps invite errors to quiet copy, never the client message, and stays open", async () => {
    const user = userEvent.setup();
    const client = renderInviteThread(makeMe({ following: ["moth light", "heron"] }));
    (client.invite as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new StitchedError("not-allowed", "raw invite prose"),
    );

    await user.click(screen.getByRole("button", { name: "invite a writer" }));
    const dialog = await screen.findByRole("dialog", { hidden: true });
    await user.click(within(dialog).getByRole("button", { name: "heron (following)", hidden: true }));

    expect(await screen.findByText("that isn't allowed here.")).toBeTruthy();
    expect(screen.queryByText("raw invite prose")).toBeNull();
    expect(within(dialog).getByText("invite a writer")).toBeTruthy();
  });

  it("is hidden for non-participants, signed-out readers, and knotted threads", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    expect(screen.queryByRole("button", { name: "invite a writer" })).toBeNull();
    cleanup();

    renderInviteThread(null);
    expect(screen.queryByRole("button", { name: "invite a writer" })).toBeNull();
    cleanup();

    renderWith(
      makeState({ threads: [inviteThread, writersThread] }),
      <ThreadView
        thread={{ ...inviteThread, knottedAt: hoursAgo(1) }}
        variant="full"
      />,
    );
    expect(screen.queryByRole("button", { name: "invite a writer" })).toBeNull();
  });
});

describe("share placement", () => {
  it("puts share in a knotted card's meta row, not an open card's", () => {
    renderWith(makeState(), <ThreadView thread={knottedThread} variant="card" />);
    expect(screen.getByRole("button", { name: "share thread knotted-1" })).toBeTruthy();
    cleanup();

    renderWith(makeState(), <ThreadView thread={openThread} variant="card" />);
    expect(screen.queryByRole("button", { name: "share thread open-1" })).toBeNull();
  });

  it("puts share next to keep in the full thread footer", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    expect(screen.getByRole("button", { name: "share thread open-1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "keep The tide was turning" })).toBeTruthy();
  });

  it("gives the footer icons and the invite link one shared height (taste)", () => {
    renderWith(makeState({ threads: [inviteThread] }), <ThreadView thread={inviteThread} variant="full" />);
    const invite = screen.getByRole("button", { name: "invite a writer" });
    expect(invite.className).toContain("min-h-11");
    expect(invite.className).toContain("px-0");
    const keep = screen.getByRole("button", { name: "keep Invite me in" });
    expect(keep.className).toContain("min-h-11");
    expect(keep.className).toContain("min-w-11");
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

    expect(screen.getByRole("link", { name: /back to all threads/ }).getAttribute("href")).toBe("/");
    expect(
      screen.getByText("you opened this thread. knot it when it feels complete."),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "knot it" }));
    expect(
      await screen.findByText("it will be complete. no one can add a stitch to it."),
    ).toBeTruthy();

    const confirmButtons = screen
      .getAllByRole("button", { name: "knot it", hidden: true })
      .filter((button) => button.closest('[role="dialog"]') !== null);
    expect(confirmButtons).toHaveLength(1);
    await user.click(confirmButtons[0] as HTMLElement);
    expect(client.knot).toHaveBeenCalledWith("mine-1");
  });

  it("previews the finished colophon before knotting: closing knot, hands in order, no counts", async () => {
    const user = userEvent.setup();
    const mine = makeThread({
      id: "mine-preview",
      title: "Mine to knot",
      stitches: [
        makeStitch({ id: "pv1", threadId: "mine-preview", isMine: true, signature: "named", penName: "wren" }),
        makeStitch({ id: "pv2", threadId: "mine-preview", hand: "hand-2", signature: "named", penName: "heron", text: "Another hand joins." }),
        makeStitch({ id: "pv3", threadId: "mine-preview", hand: "hand-3", text: "And a third voice." }),
      ],
    });
    renderWith(makeState({ threads: [mine] }), <ThreadView thread={mine} variant="full" />);

    await user.click(screen.getByRole("button", { name: "knot it" }));
    await screen.findByText("it will be complete. no one can add a stitch to it.");

    const preview = document.querySelector("[data-colophon-preview]");
    expect(preview).not.toBeNull();
    expect(preview?.querySelector('[data-knot-mark="closing"]')).not.toBeNull();
    expect(preview?.textContent).toContain("wren");
    expect(preview?.textContent).toContain("heron");
    expect((preview?.textContent ?? "").indexOf("wren")).toBeLessThan((preview?.textContent ?? "").indexOf("heron"));
    expect(preview?.textContent).toContain("anonymous hands leave no mark.");
    expect(preview?.textContent).not.toMatch(/\d+\s+(hands|signed)/);
    expect(preview?.textContent).not.toContain("signed");
  });

  it("keeps the knot confirm open and toasts mapped copy when knotting fails", async () => {
    const user = userEvent.setup();
    const mine = makeThread({
      id: "mine-2",
      title: "Mine to knot",
      stitches: [
        makeStitch({ id: "n1", threadId: "mine-2", isMine: true, signature: "named", penName: "wren" }),
        makeStitch({ id: "n2", threadId: "mine-2", hand: "hand-2", text: "Another hand joins." }),
        makeStitch({ id: "n3", threadId: "mine-2", hand: "hand-3", text: "And a third voice." }),
      ],
    });
    const client = renderWith(makeState(), <ThreadView thread={mine} variant="full" />);
    (client.knot as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("raw knot prose"));

    await user.click(screen.getByRole("button", { name: "knot it" }));
    const confirm = (await screen.findAllByRole("button", { name: "knot it", hidden: true })).find(
      (button) => button.closest('[role="dialog"]') !== null,
    ) as HTMLElement;
    await user.click(confirm);

    expect(await screen.findByText("something went wrong. try again.")).toBeTruthy();
    expect(screen.queryByText("raw knot prose")).toBeNull();
    expect(screen.getByText("it will be complete. no one can add a stitch to it.")).toBeTruthy();
  });

  it("plays thread.knot, then sheet.close after the foreground window (sound#5)", async () => {
    const user = userEvent.setup();
    const fake = makeFakeSound();
    const mine = makeThread({
      id: "mine-sound",
      title: "Mine to knot",
      stitches: [
        makeStitch({ id: "ms1", threadId: "mine-sound", isMine: true, signature: "named", penName: "wren" }),
        makeStitch({ id: "ms2", threadId: "mine-sound", hand: "hand-2", text: "Another hand joins." }),
        makeStitch({ id: "ms3", threadId: "mine-sound", hand: "hand-3", text: "And a third voice." }),
      ],
    });
    const client = makeFakeClient(makeState({ threads: [mine] }));
    render(
      <StitchedProvider client={client}>
        <FakeSoundProvider api={fake.api}>
          <Toaster>
            <ThreadView thread={mine} variant="full" />
          </Toaster>
        </FakeSoundProvider>
      </StitchedProvider>,
    );

    await user.click(screen.getByRole("button", { name: "knot it" }));
    const confirm = (await screen.findAllByRole("button", { name: "knot it", hidden: true })).find(
      (button) => button.closest('[role="dialog"]') !== null,
    ) as HTMLElement;
    await user.click(confirm);

    expect(client.knot).toHaveBeenCalledWith("mine-sound");
    await waitFor(() => expect(fake.names()).toContain("sheet.close"), { timeout: 3000 });
    const names = fake.names();
    expect(names.indexOf("thread.knot")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("sheet.close")).toBeGreaterThan(names.indexOf("thread.knot"));
  });

  it("does not offer the slip when the reader navigated away inside the delay (code#8)", async () => {
    const user = userEvent.setup();
    const mine = makeThread({
      id: "mine-away",
      title: "Mine to knot",
      stitches: [
        makeStitch({ id: "aw1", threadId: "mine-away", isMine: true, signature: "named", penName: "wren" }),
        makeStitch({ id: "aw2", threadId: "mine-away", hand: "hand-2", text: "Another hand joins." }),
        makeStitch({ id: "aw3", threadId: "mine-away", hand: "hand-3", text: "And a third voice." }),
      ],
    });
    window.history.pushState({}, "", "/t/mine-away");
    try {
      renderWith(makeState({ threads: [mine] }), <ThreadView thread={mine} variant="full" />);

      await user.click(screen.getByRole("button", { name: "knot it" }));
      const confirm = (await screen.findAllByRole("button", { name: "knot it", hidden: true })).find(
        (button) => button.closest('[role="dialog"]') !== null,
      ) as HTMLElement;
      await user.click(confirm);

      // Away before the 350 ms close delay elapses: the hidden page must
      // not open its share sheet over the new one.
      window.history.pushState({}, "", "/");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      expect(document.querySelector("[data-share-open]")).toBeNull();
    } finally {
      window.history.pushState({}, "", "/");
    }
  });
});

describe("hand marks in reading", () => {
  const mark = (id: string, strokes: number[][]): HandMark => ({
    id,
    width: 200,
    height: 70,
    strokes,
    createdAt: NOW,
  });
  const heronFirst = mark("heron-1", [[5, 5, 15, 5, 15, 15, 5, 15]]);
  const heronLast = mark("heron-2", [[100, 5, 180, 5, 180, 40, 100, 40]]);
  const pale = mark("pale-1", [[20, 20, 60, 20, 60, 50, 20, 50]]);
  const stray = mark("stray", [[30, 30, 90, 30, 90, 55, 30, 55]]);

  const colophonThread = makeThread({
    id: "colophon-1",
    title: "Signed by two hands",
    knottedAt: hoursAgo(1),
    stitches: [
      // Anonymous contributes nothing, even with a mark wrongly pinned on it.
      makeStitch({ id: "c1", threadId: "colophon-1", hand: "hand-1", handMark: stray, text: "An unsigned opening." }),
      makeStitch({ id: "c2", threadId: "colophon-1", hand: "hand-2", signature: "named", penName: "heron", handMark: heronFirst, text: "Heron signs first." }),
      makeStitch({ id: "c3", threadId: "colophon-1", hand: "hand-3", signature: "named", penName: "moth light", text: "Moth light has no mark." }),
      makeStitch({ id: "c4", threadId: "colophon-1", hand: "hand-4", signature: "named", penName: "pale finch", handMark: pale, text: "Pale finch signs too." }),
      makeStitch({ id: "c5", threadId: "colophon-1", hand: "hand-2", signature: "named", penName: "heron", handMark: heronLast, text: "Heron signs again, newer mark." }),
    ],
  });

  it("colophon lists named hands in first-appearance order under a hands label, anonymous excluded", () => {
    renderWith(makeState(), <ThreadView thread={colophonThread} variant="full" />);
    expect(screen.getByText("hands")).toBeTruthy();
    const box = document.querySelector("[data-colophon]");
    expect(box).not.toBeNull();
    const links = within(box as HTMLElement).getAllByRole("link").map((a) => a.textContent);
    expect(links).toEqual(["heron", "moth light", "pale finch"]);
    expect(
      within(box as HTMLElement).getAllByRole("link").map((a) => a.getAttribute("href")),
    ).toEqual(["/w/heron", "/w/moth%20light", "/w/pale%20finch"]);
  });

  it("colophon pins each writer's last named mark, and a markless writer shows only a serif italic name", () => {
    renderWith(makeState(), <ThreadView thread={colophonThread} variant="full" />);
    const box = document.querySelector("[data-colophon]") as HTMLElement;
    const imgs = within(box).getAllByRole("img");
    expect(imgs.map((img) => img.getAttribute("aria-label"))).toEqual([
      "heron's hand mark",
      "pale finch's hand mark",
    ]);
    // Heron's shown mark is the later pin (x around 100..180), not the first.
    const heronPath = imgs[0]?.querySelector("path")?.getAttribute("d") ?? "";
    expect(heronPath).toContain("Q100 5");
    expect(heronPath).not.toContain("Q5 5");
    // No mark for the markless or the anonymous hand.
    expect(within(box).queryByRole("img", { name: "moth light's hand mark" })).toBeNull();
    const moth = within(box).getByRole("link", { name: "moth light" });
    expect(moth.className).toContain("font-serif");
    expect(moth.className).toContain("italic");
    // Colophon size.
    expect(imgs[0]?.getAttribute("class")).toContain("w-18");
  });

  it("colophon marks replay staggered once seen", async () => {
    renderWith(makeState(), <ThreadView thread={colophonThread} variant="full" />);
    const box = document.querySelector("[data-colophon]") as HTMLElement;
    await waitFor(() => {
      expect(box.querySelectorAll("clipPath animate").length).toBeGreaterThan(1);
    });
    const begins = [...box.querySelectorAll("clipPath animate")]
      .map((a) => Number.parseFloat(a.getAttribute("begin") ?? "0"))
      .sort((a, b) => a - b);
    expect(begins.length).toBeGreaterThan(1);
    expect(begins[0]).toBeCloseTo(0, 5);
    // Pale finch is third in order: its replay starts 300ms in (2 x 150ms).
    expect(begins.some((b) => Math.abs(b - 0.3) < 0.001)).toBe(true);
  });

  it("shows the colophon on a knotted card too, and nowhere on an open thread", () => {
    renderWith(makeState(), <ThreadView thread={colophonThread} variant="card" />);
    expect(screen.getByText("hands")).toBeTruthy();
    expect(screen.getByRole("img", { name: "heron's hand mark" })).toBeTruthy();
    cleanup();

    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    expect(document.querySelector("[data-colophon]")).toBeNull();
  });

  it("stitch note shows the pinned mark only for a named stitch that has one", () => {
    const thread = makeThread({
      id: "note-1",
      title: "Notes",
      stitches: [
        makeStitch({ id: "n1", threadId: "note-1", hand: "hand-1", signature: "named", penName: "moth light", handMark: pale, text: "Named and signed in ink." }),
        makeStitch({ id: "n2", threadId: "note-1", hand: "hand-2", handMark: stray, text: "Anonymous, mark wrongly pinned." }),
        makeStitch({ id: "n3", threadId: "note-1", hand: "hand-3", signature: "named", penName: "heron", text: "Named but never drew one." }),
      ],
    });
    renderWith(makeState(), <ThreadView thread={thread} variant="full" />);

    fireEvent.focusIn(screen.getByRole("button", { name: "stitch 1 of 3 by moth light" }));
    const img = screen.getByRole("img", { name: "moth light's hand mark" });
    expect(img.getAttribute("class")).toContain("w-22");

    fireEvent.focusIn(screen.getByRole("button", { name: "stitch 2 of 3 by anonymous" }));
    expect(screen.queryByRole("img", { name: "moth light's hand mark" })).toBeNull();

    fireEvent.focusIn(screen.getByRole("button", { name: "stitch 3 of 3 by heron" }));
    expect(screen.queryByRole("img", { name: "heron's hand mark" })).toBeNull();
  });
});

describe("the note, the dim and the headings", () => {
  it("mounts the note only for the active stitch, as a group linked by aria-controls", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    expect(document.querySelectorAll("[data-stitch-note]")).toHaveLength(0);

    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.focusIn(knot);

    const notes = document.querySelectorAll("[data-stitch-note]");
    expect(notes).toHaveLength(1);
    expect(notes[0]?.getAttribute("role")).toBe("group");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(knot.getAttribute("aria-controls")).toBe(notes[0]?.getAttribute("id"));
  });

  it("dims other stitches in ink-soft, never by opacity on the reading text", () => {
    renderWith(makeState(), <ThreadView thread={openThread} variant="full" />);
    fireEvent.focusIn(screen.getByRole("button", { name: "stitch 2 of 3 by moth light" }));

    const dimmed = document.querySelector('[data-stitch-index="0"]') as HTMLElement;
    expect(dimmed.getAttribute("data-dimmed")).toBe("true");
    expect(dimmed.className).not.toContain("opacity-60");
    const text = dimmed.querySelector("[data-stitch-text] p");
    expect(text?.className).toContain("text-ink-soft");
    const active = document.querySelector('[data-stitch-index="1"] [data-stitch-text] p');
    expect(active?.className).toContain("text-ink");
    expect(active?.className).not.toContain("text-ink-soft");
  });

  it("lets Tab leave a signed-in reader's own control-less knot", async () => {
    const user = userEvent.setup();
    const mine = makeThread({
      id: "mine-note",
      title: "Mine",
      stitches: [
        makeStitch({ id: "mn1", threadId: "mine-note", isMine: true, text: "My anonymous words." }),
        makeStitch({ id: "mn2", threadId: "mine-note", hand: "hand-2", text: "Another hand." }),
      ],
    });
    renderWith(makeState(), <ThreadView thread={mine} variant="full" />);
    const knot = screen.getByRole("button", { name: "stitch 1 of 2 by you, as anonymous" });
    knot.focus();
    fireEvent.focusIn(knot);
    await user.tab();
    expect(document.activeElement).not.toBe(knot);
  });

  it("gives the feed a visually-hidden h1 and untitled threads one from their first words", () => {
    renderWith(makeState(), <Feed />);
    const feedHeading = screen.getByRole("heading", { level: 1, name: "stitched thoughts" });
    expect(feedHeading.className).toContain("sr-only");
    cleanup();

    renderWith(makeState(), <ThreadView thread={longThread} variant="full" />);
    const heading = screen.getByRole("heading", { level: 1, name: /w1 w2 w3/ });
    expect(heading.className).toContain("sr-only");
  });

  it("pages the feed: first page of cards, then appends as the sentinel intersects, without duplicates", async () => {
    const instances: { callback: IntersectionObserverCallback; targets: Set<Element> }[] = [];
    class MockObserver {
      callback: IntersectionObserverCallback;
      targets = new Set<Element>();
      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
        instances.push(this);
      }
      observe(el: Element) {
        this.targets.add(el);
      }
      unobserve(el: Element) {
        this.targets.delete(el);
      }
      disconnect() {
        this.targets.clear();
      }
    }
    vi.stubGlobal("IntersectionObserver", MockObserver);
    try {
      const many = Array.from({ length: 35 }, (_, i) =>
        makeThread({
          id: `win-${i}`,
          title: `Window thread ${i}`,
          stitches: [makeStitch({ id: `win-s${i}`, threadId: `win-${i}`, text: `opening words ${i}` })],
        }),
      );
      renderWith(makeState({ threads: many, seed: "" }), <Feed />);
      // One heading per card; stitch rows are articles too, so count cards by heading.
      // The fake harness pages 20 at a time (plan 04 page size).
      await waitFor(() => {
        expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(20);
      });

      act(() => {
        for (const instance of instances) {
          for (const target of instance.targets) {
            instance.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], instance as unknown as IntersectionObserver);
          }
        }
      });
      await waitFor(() => {
        expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(35);
      });
      const headings = screen.getAllByRole("heading", { level: 2 }).map((el) => el.textContent);
      expect(new Set(headings).size).toBe(35);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("knot sound gates", () => {
  function renderWithSound(state: ClientState, ui: ReactNode) {
    const fake = makeFakeSound();
    const client = makeFakeClient(state);
    render(
      <StitchedProvider client={client}>
        <FakeSoundProvider api={fake.api}>
          <Toaster>{ui}</Toaster>
        </FakeSoundProvider>
      </StitchedProvider>,
    );
    return { fake, client };
  }

  it("sounds a hover pluck only after real pointer movement, never from a layout shift", () => {
    const { fake } = renderWithSound(makeState(), <ThreadView thread={openThread} variant="full" />);
    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });

    // A knot sliding under a parked cursor fires pointerenter with no
    // movement: the reveal shows, but nothing sounds (sound#9).
    fireEvent.pointerEnter(knot, { pointerType: "mouse" });
    expect(fake.count("knot.hover")).toBe(0);

    fireEvent.pointerMove(document.body, { pointerType: "mouse" });
    fireEvent.pointerEnter(knot, { pointerType: "mouse" });
    expect(fake.count("knot.hover")).toBe(1);
    const played = fake.plays[fake.plays.length - 1];
    expect(played?.opts?.via).toBe("hover");
    expect(played?.opts?.scrolling).toBe(false);
    expect(played?.opts?.knotId).toBe("open-1:1");
  });

  it("passes scrolling to the engine within 150ms of a scroll, so no pluck sounds", () => {
    const { fake } = renderWithSound(makeState(), <ThreadView thread={openThread} variant="full" />);
    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });

    fireEvent.pointerMove(document.body, { pointerType: "mouse" });
    fireEvent.scroll(window);
    fireEvent.pointerEnter(knot, { pointerType: "mouse" });

    const played = fake.plays[fake.plays.length - 1];
    expect(played?.name).toBe("knot.hover");
    expect(played?.opts?.scrolling).toBe(true);
  });

  it("counts a focus pluck as keyboard only when the last input was Tab", () => {
    const { fake } = renderWithSound(makeState(), <ThreadView thread={openThread} variant="full" />);
    const knot2 = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    const knot1 = screen.getByRole("button", { name: "stitch 1 of 3 by anonymous" });

    fireEvent.keyDown(document.body, { key: "Tab" });
    fireEvent.focusIn(knot2);
    let played = fake.plays[fake.plays.length - 1];
    expect(played?.opts?.keyboardFocus).toBe(true);
    expect(played?.opts?.via).toBe("keyboard");

    // A mouse click focuses too, but it is not keyboard focus (sound#15):
    // under reduced motion the engine drops exactly this pluck.
    fireEvent.pointerDown(document.body, { pointerType: "mouse" });
    fireEvent.focusIn(knot1);
    played = fake.plays[fake.plays.length - 1];
    expect(played?.opts?.keyboardFocus).toBe(false);
    expect(played?.opts?.via).toBe("focus");
  });

  it("replays thread.open on pageshow and popstate revisits, and silences the restored focus pluck", async () => {
    const { fake } = renderWithSound(makeState(), <ThreadView thread={openThread} variant="full" />);
    /* The open play defers one tick out of the navigation commit
       (perf-nav F9), so it lands asynchronously, still exactly once. */
    await waitFor(() => {
      expect(fake.count("thread.open")).toBeGreaterThanOrEqual(1);
    });

    fake.plays.length = 0;
    act(() => {
      window.dispatchEvent(new Event("pageshow"));
    });
    await waitFor(() => {
      expect(fake.count("thread.open")).toBe(1);
    });

    fake.plays.length = 0;
    act(() => {
      window.dispatchEvent(new Event("popstate"));
    });
    await waitFor(() => {
      expect(fake.count("thread.open")).toBe(1);
    });

    // Focus restored by that same pageshow must not pluck.
    const knot = screen.getByRole("button", { name: "stitch 1 of 3 by anonymous" });
    fireEvent.focusIn(knot);
    expect(fake.count("knot.hover")).toBe(0);
  });

  it("keeps the note mounted while its share sheet is open (thread F1 settle gate)", async () => {
    renderWithSound(makeState(), <ThreadView thread={openThread} variant="full" />);
    const user = userEvent.setup();
    const knot = screen.getByRole("button", { name: "stitch 2 of 3 by moth light" });
    fireEvent.pointerEnter(knot, { pointerType: "mouse" });
    const shareBtn = await screen.findByRole("button", { name: "share stitch s2" });
    await user.click(shareBtn);
    // The pointer leaving the thread would normally settle the note;
    // with the sheet open the note (and its sheet) must stand.
    const body = document.querySelector("[data-thread-body]");
    fireEvent.pointerLeave(body as HTMLElement);
    expect(screen.getByRole("button", { name: "share stitch s2" })).toBeTruthy();
  });
});

describe("your move; land on the new stitch", () => {
  const movedMine = makeThread({
    id: "moved-mine",
    title: "Warm Milk at Midnight",
    stitches: [
      makeStitch({ id: "m1", threadId: "moved-mine", text: "A stranger opened this thread." }),
      makeStitch({
        id: "m2",
        threadId: "moved-mine",
        hand: "hand-mine",
        isMine: true,
        signature: "named",
        penName: "wren",
        text: "I stitched here once.",
        createdAt: hoursAgo(4),
      }),
      makeStitch({
        id: "m3",
        threadId: "moved-mine",
        hand: "hand-marrow",
        signature: "named",
        penName: "marrow",
        text: "Marrow added the newest stitch.",
        createdAt: hoursAgo(1),
      }),
    ],
  });

  const movedOpened = makeThread({
    id: "moved-opened",
    title: "Quiet Harbour",
    stitches: [
      makeStitch({ id: "o1", threadId: "moved-opened", text: "I only read the opening." }),
      makeStitch({
        id: "o2",
        threadId: "moved-opened",
        hand: "hand-other",
        text: "Someone unsigned continued it.",
        createdAt: hoursAgo(2),
      }),
    ],
  });

  function movedState(extra: Partial<ClientState> = {}): ClientState {
    return makeState({
      threads: [movedMine, movedOpened, openThread],
      me: makeMe({ lastReadStitchIds: { "moved-opened": "o1" } }),
      ...extra,
    });
  }

  it("shows uncounted your-move lines above the open tab for threads I stitched or opened", async () => {
    renderWith(movedState(), <Feed />);

    const marrow = await screen.findByRole("link", { name: /marrow continued/ });
    expect(marrow.textContent).toBe('marrow continued "warm milk at midnight".');
    expect(marrow.getAttribute("href")).toBe("/t/moved-mine#new");
    expect(marrow.textContent).not.toMatch(/\d/);
    const someone = screen.getByRole("link", { name: /someone continued/ });
    expect(someone.textContent).toBe('someone continued "quiet harbour".');
    expect(someone.getAttribute("href")).toBe("/t/moved-opened#new");
    // Newest move first.
    expect(
      marrow.compareDocumentPosition(someone) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const section = document.querySelector("[data-your-move]");
    expect(section).toBeTruthy();
    expect(
      section!.compareDocumentPosition(screen.getByRole("tab", { name: "open" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows at most three lines and nothing when nothing moved since I looked", async () => {
    const threads = ["alpha", "bravo", "charlie", "delta"].map((name, index) =>
      makeThread({
        id: `cap-${name}`,
        title: `${name} thread`,
        stitches: [
          makeStitch({ id: `cap-${name}-1`, threadId: `cap-${name}`, isMine: true, text: "Mine." }),
          makeStitch({
            id: `cap-${name}-2`,
            threadId: `cap-${name}`,
            hand: `hand-${name}`,
            signature: "named",
            penName: "marrow",
            text: "Moved.",
            createdAt: hoursAgo(index + 1),
          }),
        ],
      }),
    );
    renderWith(makeState({ threads }), <Feed />);
    await waitFor(() => {
      expect(document.querySelectorAll("[data-your-move] a")).toHaveLength(3);
    });

    cleanup();
    renderWith(
      movedState({
        me: makeMe({
          lastReadStitchIds: { "moved-opened": "o2", "moved-mine": "m3" },
        }),
      }),
      <Feed />,
    );
    await screen.findByRole("heading", { name: "Warm Milk at Midnight" });
    expect(document.querySelector("[data-your-move]")).toBeNull();
  });

  it("rules above the first unseen stitch in the full thread and marks the thread read", async () => {
    window.history.pushState(null, "", "/t/moved-mine");
    const client = renderWith(
      makeState({
        threads: [movedMine],
        me: makeMe({ lastReadStitchIds: { "moved-mine": "m2" } }),
      }),
      <ThreadView thread={movedMine} variant="full" />,
    );

    expect(screen.getByText("new since you last read")).toBeTruthy();
    const rule = document.querySelector("[data-new-since-rule]");
    const firstNew = document.querySelector('[data-stitch-index="2"]');
    expect(rule).toBeTruthy();
    expect(firstNew).toBeTruthy();
    expect(
      rule!.compareDocumentPosition(firstNew as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(firstNew?.getAttribute("data-new-stitch")).toBe("true");

    // Opening marks the thread read, but the frozen rule stays for this visit.
    await waitFor(() => expect(client.markThreadRead).toHaveBeenCalledWith("moved-mine"));
    expect(screen.getByText("new since you last read")).toBeTruthy();
    window.history.pushState(null, "", "/");
  });

  it("shows no rule on a feed card", () => {
    renderWith(
      makeState({
        threads: [movedMine],
        me: makeMe({ lastReadStitchIds: { "moved-mine": "m2" } }),
      }),
      <ThreadView thread={movedMine} variant="card" />,
    );
    expect(screen.queryByText("new since you last read")).toBeNull();
    expect(document.querySelector("[data-new-since-rule]")).toBeNull();
  });

  it("lands a #new arrival scrolled to the new stitch, washed once, focus in the composer", async () => {
    window.history.pushState(null, "", "/t/moved-mine#new");
    try {
      renderWith(
        makeState({
          threads: [movedMine],
          me: makeMe({ lastReadStitchIds: { "moved-mine": "m2" } }),
        }),
        <ThreadView thread={movedMine} variant="full" />,
      );

      await waitFor(() => {
        const washed = document.querySelectorAll("[data-landing-wash]");
        expect(washed).toHaveLength(1);
        expect(washed[0]?.closest("[data-stitch-index]")?.getAttribute("data-stitch-index")).toBe("2");
      });
      await waitFor(() => {
        expect(document.activeElement?.getAttribute("aria-label")).toBe("add a stitch");
      });
    } finally {
      window.history.pushState(null, "", "/");
    }
  });
});

describe("meta line tags and language (round 3 WP1)", () => {
  const taggedThread = makeThread({
    id: "tagged-1",
    title: "Tagged thread",
    tags: ["casa", "pan caliente"],
    lang: "en",
    stitches: [makeStitch({ id: "tg1", threadId: "tagged-1", text: "An opening with tags." })],
  });

  const spanishThread = makeThread({
    id: "spanish-1",
    title: "El faro",
    tags: ["faros"],
    lang: "es",
    stitches: [
      makeStitch({ id: "sp1", threadId: "spanish-1", text: "El faro se apagó una noche de diciembre." }),
    ],
  });

  it("shows each card tag as a quiet link to its search (ui1); the full meta line links the hub (SEO-A)", () => {
    renderWith(makeState({ threads: [taggedThread] }), <ThreadView thread={taggedThread} variant="card" />);

    const casa = screen.getByRole("link", { name: "search #casa" });
    expect(casa.getAttribute("href")).toBe("/search?q=%23casa");
    expect(casa.textContent).toBe("#casa");
    expect(casa.className).toContain("underline-offset-4");
    expect(casa.className).toContain("hover:underline");

    const pan = screen.getByRole("link", { name: "search #pan caliente" });
    expect(pan.getAttribute("href")).toBe("/search?q=%23pan%20caliente");
    expect(pan.textContent).toBe("#pan caliente");
  });

  it("names the language only outside the reader's languages", () => {
    renderWith(
      makeState({ threads: [spanishThread], readLanguages: ["en"], me: makeMe({ readLanguages: ["en"] }) }),
      <ThreadView thread={spanishThread} variant="full" />,
    );
    expect(screen.getByText("spanish")).toBeTruthy();
    expect(screen.getByRole("link", { name: "open #faros" })).toBeTruthy();
  });

  it("stays quiet about the language inside the reader's languages, or when all are read", () => {
    renderWith(
      makeState({ threads: [spanishThread], readLanguages: ["es"], me: makeMe({ readLanguages: ["es"] }) }),
      <ThreadView thread={spanishThread} variant="full" />,
    );
    expect(screen.queryByText("spanish")).toBeNull();
  });

  it("shows no language name when the reader reads every language", () => {
    renderWith(
      makeState({ threads: [spanishThread], readLanguages: [] }),
      <ThreadView thread={spanishThread} variant="card" />,
    );
    expect(screen.queryByText("spanish")).toBeNull();
    expect(screen.getByRole("link", { name: "search #faros" })).toBeTruthy();
  });
});

describe("below-fold machinery mounts after paint (perf-nav F8/F11)", () => {
  it("stands the composer shell first, then mounts the composer without a hash landing", async () => {
    renderWith(makeState({ threads: [openThread] }), <ThreadView thread={openThread} variant="full" />);
    expect(document.querySelector("[data-composer-shell]")).toBeTruthy();
    expect(screen.queryByLabelText("add a stitch")).toBeNull();
    expect(await screen.findByLabelText("add a stitch")).toBeTruthy();
    expect(document.querySelector("[data-composer-shell]")).toBeNull();
  });

  it("mounts the composer at once on an add-hash landing so focus lands first try", async () => {
    window.history.pushState(null, "", "/t/open-1#" + "add");
    renderWith(makeState({ threads: [openThread] }), <ThreadView thread={openThread} variant="full" />);
    expect(screen.getByLabelText("add a stitch")).toBeTruthy();
    expect(document.querySelector("[data-composer-shell]")).toBeNull();
  });

  it("mounts the knot dialog on first intent, not at page mount", async () => {
    const user = userEvent.setup();
    renderWith(makeState({ threads: [inviteThread] }), <ThreadView thread={inviteThread} variant="full" />);
    const trigger = screen.getByRole("button", { name: "knot it" });
    expect(trigger.getAttribute("aria-haspopup")).toBeNull();
    expect(screen.queryByText("knot this thread?")).toBeNull();
    await user.click(trigger);
    expect(await screen.findByText("knot this thread?")).toBeTruthy();
    const mounted = screen.getAllByRole("button", { name: "knot it", hidden: true })[0];
    expect(mounted?.getAttribute("aria-haspopup")).toBe("dialog");
  });
});
