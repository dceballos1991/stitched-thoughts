import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Draft, Me, NewThreadDraft } from "@/domain/types";
import { Feed } from "./feed";
import { HeroEntry } from "./hero-entry";

/*
 * Feed renders thread cards, which import the people and share
 * packages; these doubles mirror their entry contracts, as in
 * daily-strip.test.tsx.
 */
vi.mock("@/features/people", async () => {
  const React = await import("react");
  return {
    PenNameLink: ({ penName, className }: { penName: string; className?: string }) =>
      React.createElement("a", { href: `/w/${encodeURIComponent(penName)}`, className }, penName),
    FollowButton: ({ penName }: { penName: string }) =>
      React.createElement("button", { type: "button" }, `follow ${penName}`),
  };
});

vi.mock("@/features/share", async () => {
  const React = await import("react");
  return {
    ShareButton: () => React.createElement("button", { type: "button" }, "share"),
    ShareStitchButton: () => React.createElement("button", { type: "button" }, "share stitch"),
  };
});

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => window.location.pathname,
}));

const NOW = "2026-12-11T12:00:00.000Z";
const LINE_TEXT = "the orchard gate stood open toward";
const FIRST_SAMPLE = "the ferry light stayed on long after";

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
    seed: "glove",
    seedGloss: null,
    dailyLine: { id: "en-011", text: LINE_TEXT, date: "2026-12-11", lang: "en" },
    now: NOW,
    readLanguages: [],
    ...partial,
  };
}

function makeFake(initial: ClientState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const saveDraft = vi.fn<(draft: Draft) => Promise<void>>(async () => {});
  const discardDraft = vi.fn<(key: { kind: "new-thread" }) => Promise<void>>(async () => {});
  const client = {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    getServerSnapshot: () => state,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    claimPenName: vi.fn(async () => {}),
    checkPenNameAvailability: vi.fn(async () => ({ available: true })),
    fetchFeedPage: vi.fn(async () => ({ cards: [], nextCursor: null })),
    fetchThread: vi.fn(async () => null),
    fetchProfilePage: vi.fn(async () => ({ profile: null, nextCursor: null })),
    fetchNotificationsPage: vi.fn(async () => ({ notifications: [], nextCursor: null })),
    getInviteCandidates: vi.fn(async () => []),
    fetchSeed: vi.fn(async () => ({ word: state.seed, gloss: null })),
    fetchSentInvites: vi.fn(async () => []),
    openThread: vi.fn(async () => {
      throw new Error("unused in hero tests");
    }),
    addStitch: vi.fn(async () => {
      throw new Error("unused in hero tests");
    }),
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
    saveDraft,
    discardDraft,
  } as unknown as StitchedClient;
  return {
    client,
    saveDraft,
    discardDraft,
    replace(next: ClientState) {
      state = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function renderHero(
  state: ClientState,
  ui: ReactNode = <HeroEntry />,
): ReturnType<typeof makeFake> {
  const fake = makeFake(state);
  render(<StitchedProvider client={fake.client}>{ui}</StitchedProvider>);
  return fake;
}

function heroTextarea(): HTMLTextAreaElement {
  const el = document.querySelector<HTMLTextAreaElement>('[data-hero] textarea');
  if (el === null) {
    throw new Error("no hero textarea");
  }
  return el;
}

function stubReducedMotion(matches: boolean): void {
  vi.stubGlobal(
    "matchMedia",
    (query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? matches : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }),
  );
}

beforeEach(() => {
  stubReducedMotion(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("hero typewriter", () => {
  it("types sample openings while idle, then moves on", () => {
    vi.useFakeTimers();
    renderHero(makeState());
    const box = heroTextarea();
    /* While idle the field's own placeholder stands down; the sample
       types over it on the float primitive (aria-hidden). */
    expect(box.placeholder).toBe("");
    const overlay = () => document.querySelector<HTMLElement>("[data-hero-auto]");
    expect(overlay()).not.toBeNull();
    /* The invisible sizer reserves the wrapped height on narrow screens. */
    expect(document.querySelector("[data-hero-sizer]")).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1600);
    });
    const first = overlay()?.textContent ?? "";
    expect(first.length).toBeGreaterThan(0);
    expect(FIRST_SAMPLE.startsWith(first)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(14000);
    });
    /* The loop holds, erases and types the next sample (today's seed
       joins the pool as a quoted fragment). */
    expect(overlay()?.textContent ?? "").not.toBe(FIRST_SAMPLE);
  });

  it("pauses the loop while the tab is hidden", () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    try {
      renderHero(makeState());
      expect(document.querySelector("[data-hero-auto]")).toBeNull();
      expect(heroTextarea().placeholder).toBe(FIRST_SAMPLE);
      act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(document.querySelector("[data-hero-auto]")).toBeNull();
    } finally {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
    }
  });

  it("never types under reduced motion: one static sample stands", () => {
    vi.useFakeTimers();
    stubReducedMotion(true);
    renderHero(makeState());
    const box = heroTextarea();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(box.placeholder).toBe(FIRST_SAMPLE);
    expect(document.querySelector("[data-hero-auto]")).toBeNull();
    expect(document.querySelector("[data-hero-sizer]")).toBeNull();
  });

  it("shows the plain prompt once focused and empty", async () => {
    const user = userEvent.setup();
    renderHero(makeState());
    const box = heroTextarea();
    await user.click(box);
    expect(box.placeholder).toBe("begin the thread...");
  });
});

describe("hero writing and the sheet", () => {
  it("autosaves hero words as the resting draft, preserving kept fields", async () => {
    const user = userEvent.setup();
    const resting: NewThreadDraft = {
      kind: "new-thread",
      form: "poem",
      title: "night ferry",
      text: "resting words here",
      signature: null,
      tags: ["harbour"],
      lang: null,
      dailyLineId: null,
      updatedAt: NOW,
    };
    const fake = renderHero(makeState({ drafts: [resting] }));
    const box = heroTextarea();
    expect(box.value).toBe("resting words here");
    await user.click(box);
    await user.type(box, " and more");
    await waitFor(() => expect(fake.saveDraft).toHaveBeenCalled());
    const saved = fake.saveDraft.mock.calls.at(-1)?.[0] as NewThreadDraft;
    expect(saved.kind).toBe("new-thread");
    expect(saved.text).toBe("resting words here and more");
    expect(saved.form).toBe("poem");
    expect(saved.title).toBe("night ferry");
    expect(saved.tags).toEqual(["harbour"]);
  });

  it("Enter opens the sheet prefilled, signed out, with no kept-aside banner over live words", async () => {
    const user = userEvent.setup();
    renderHero(makeState({ me: null }));
    const box = heroTextarea();
    await user.click(box);
    await user.type(box, "the last ferry was already past the pier when");
    await user.keyboard("{Enter}");
    const opening = await screen.findByLabelText("opening stitch");
    expect((opening as HTMLTextAreaElement).value).toBe(
      "the last ferry was already past the pier when",
    );
  });

  it("a restored resting draft opens over its resting words", async () => {
    const user = userEvent.setup();
    const resting: NewThreadDraft = {
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "words from an earlier visit",
      signature: null,
      tags: [],
      lang: null,
      dailyLineId: null,
      updatedAt: NOW,
    };
    renderHero(makeState({ drafts: [resting] }));
    await user.click(heroTextarea());
    await user.keyboard("{Enter}");
    const opening = await screen.findByLabelText("opening stitch");
    expect((opening as HTMLTextAreaElement).value).toBe("words from an earlier visit");
  });

  it("the line chip opens the sheet pinned to today's line over the hero words", async () => {
    const user = userEvent.setup();
    renderHero(makeState({ me: null }));
    const box = heroTextarea();
    await user.type(box, "already past the pier");
    await user.click(screen.getByRole("button", { name: /continue today's line/i }));
    const opening = await screen.findByLabelText("opening stitch");
    expect(opening.textContent).toContain("already past the pier");
    /* Today's line stands as the literal first sentence, inline. */
    const head = document.querySelector<HTMLElement>("[data-daily-line-head-inline]");
    expect(head?.textContent).toContain(LINE_TEXT);
  });

  it("the seed chip opens the sheet with the seed woven in", async () => {
    const user = userEvent.setup();
    renderHero(makeState({ me: null }));
    await user.click(screen.getByRole("button", { name: /use today's seed/i }));
    const opening = await screen.findByLabelText("opening stitch");
    expect((opening as HTMLTextAreaElement).value).toContain("glove");
  });

  it("the givens stand as quiet text actions, the line a step smaller on phones", () => {
    renderHero(makeState());
    const lineChip = screen.getByRole("button", { name: /continue today's line/i });
    expect(lineChip.textContent).toBe("continue today's line.");
    /* Quiet text, no box, a 44px tap height at every width. */
    expect(lineChip.className).toContain("min-h-11");
    expect(lineChip.className).toContain("text-micro");
    expect(lineChip.className).toContain("border-transparent");
    expect(lineChip.className).not.toContain("bg-paper-sunken");
    const seedChip = screen.getByRole("button", { name: /use today's seed/i });
    expect(seedChip.textContent).toBe("use the seed: glove.");
    expect(seedChip.className).toContain("min-h-11");
    /* One row of prose: a middot stands between the two actions. */
    expect(document.querySelector("[data-hero]")?.textContent).toContain("·");
    /* The line steps down below sm (full width, samples in two
       lines) and keeps title size from sm up. */
    const box = heroTextarea();
    expect(box.className).toContain("text-piece");
    expect(box.className).toContain("sm:text-title");
    const openThread = screen.getByRole("button", { name: /open a new thread sheet/i });
    expect(openThread.className).toContain("min-h-11");
  });

  it("the open-thread button opens the sheet prefilled", async () => {
    const user = userEvent.setup();
    renderHero(makeState({ me: null }));
    const box = heroTextarea();
    await user.type(box, "she kept the blue cup");
    await user.click(screen.getByRole("button", { name: /open a new thread sheet/i }));
    const opening = await screen.findByLabelText("opening stitch");
    expect((opening as HTMLTextAreaElement).value).toBe("she kept the blue cup");
  });

  it("at zero words left the line stills and the chips stand down", () => {
    renderHero(makeState({ me: makeMe({ wordsUsedToday: 100 }) }));
    expect(screen.getByText("no words left today.")).not.toBeNull();
    expect(document.querySelector("[data-hero] textarea")).toBeNull();
    expect(screen.queryByRole("button", { name: /continue today's line/i })).toBeNull();
  });
});

describe("the sheet composer float", () => {
  it("floats the writer's letters in the plain sheet", async () => {
    const user = userEvent.setup();
    renderHero(makeState({ me: null }));
    const box = heroTextarea();
    await user.type(box, "abc");
    await user.keyboard("{Enter}");
    const opening = (await screen.findByLabelText("opening stitch")) as HTMLTextAreaElement;
    expect(opening.value).toBe("abc");
    await user.click(opening);
    await user.keyboard("d");
    const spans = [...document.querySelectorAll("[data-float-char]")].map((n) => n.textContent);
    expect(spans).toContain("d");
  });

});

describe("hero in the feed", () => {
  it("the entry stands first and the today block and old prompt yield", async () => {
    renderHero(makeState(), <Feed />);
    await waitFor(() => expect(document.querySelector("[data-hero]")).not.toBeNull());
    expect(document.querySelector("[data-today-block]")).toBeNull();
    expect(screen.queryByText("start a thread...")).toBeNull();
    const heroBox = heroTextarea();
    expect(heroBox.closest("[data-hero]")).not.toBeNull();
  });

});
