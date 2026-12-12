import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import { StitchedError } from "@/data/errors";
import type { ClientState, Me } from "@/domain/types";
import { Toaster } from "@/ui";
import { FollowButton, PenNameLink } from "./index";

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

const NOW = "2026-12-11T12:00:00";

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "wren",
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

function makeState(overrides: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe(),
    threads: [],
    notifications: [],
    seed: "tide",
    now: NOW,
    readLanguages: [],
    ...overrides,
  };
}

function makeClient(initial: ClientState, toggleFollowImpl?: StitchedClient["toggleFollow"]) {
  let state = initial;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const toggleFollow =
    toggleFollowImpl ??
    vi.fn(async (penName: string) => {
      if (state.me !== null) {
        const following = state.me.following.includes(penName)
          ? state.me.following.filter((name) => name !== penName)
          : [...state.me.following, penName];
        state = { ...state, me: { ...state.me, following } };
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
    signOutEverywhere: vi.fn(async () => {}),
    requestMagicLink: vi.fn(async () => {}),
    claimPenName: vi.fn(async () => {}),
    checkPenNameAvailability: vi.fn(async () => ({ available: false })),
    fetchFeedPage: vi.fn(async () => ({ cards: [], nextCursor: null })),
    fetchThread: vi.fn(async () => null),
    fetchProfilePage: vi.fn(async () => ({ profile: null, nextCursor: null })),
    fetchNotificationsPage: vi.fn(async () => ({ notifications: [], nextCursor: null })),
    getInviteCandidates: vi.fn(async () => []),
    fetchSeed: vi.fn(async () => ({ word: "", gloss: null })),
    fetchSentInvites: vi.fn(async () => []),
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

function renderWith(client: StitchedClient, ui: React.ReactNode) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>{ui}</Toaster>
    </StitchedProvider>,
  );
}

describe("PenNameLink", () => {
  it("links a pen name to its profile, encoding the name in the href", () => {
    render(<PenNameLink penName="j. okafor" />);
    const link = screen.getByRole("link", { name: "j. okafor" });
    expect(link.getAttribute("href")).toBe("/w/j.%20okafor");
    expect(link.textContent).toBe("j. okafor");
  });

  it("is quiet: thread text with a rule-strong underline on hover", () => {
    render(<PenNameLink penName="moth" className="font-mono text-ui" />);
    const link = screen.getByRole("link", { name: "moth" });
    expect(link.className).toContain("text-thread");
    expect(link.className).toContain("decoration-rule-strong");
    expect(link.className).toContain("underline-offset-4");
    expect(link.className).toContain("hover:underline");
    expect(link.className).toContain("font-mono");
    expect(link.className).toContain("text-ui");
  });

  it("keeps the thread colour inside a data-thread subtree", () => {
    render(
      <div data-thread="3">
        <PenNameLink penName="moth" />
      </div>,
    );
    const link = screen.getByRole("link", { name: "moth" });
    expect(link.className).toContain("text-thread");
    expect(link.closest("[data-thread]")?.getAttribute("data-thread")).toBe("3");
  });
});

describe("FollowButton", () => {
  it("shows follow for a pen name not yet followed and follows on click", async () => {
    const { client, toggleFollow } = makeClient(makeState());
    renderWith(client, <FollowButton penName="moth" />);
    const button = screen.getByRole("button", { name: "follow" });
    expect(button.getAttribute("aria-pressed")).toBe("false");

    const user = userEvent.setup();
    await user.click(button);
    expect(toggleFollow).toHaveBeenCalledWith("moth");
    const following = await screen.findByRole("button", { name: "following" });
    expect(following.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows following for a followed pen name and unfollows on click", async () => {
    const { client, toggleFollow } = makeClient(
      makeState({ me: makeMe({ following: ["moth"] }) }),
    );
    renderWith(client, <FollowButton penName="moth" />);
    const button = screen.getByRole("button", { name: "following" });
    expect(button.getAttribute("aria-pressed")).toBe("true");

    const user = userEvent.setup();
    await user.click(button);
    expect(toggleFollow).toHaveBeenCalledWith("moth");
    expect(await screen.findByRole("button", { name: "follow" })).toBeTruthy();
  });

  it("is hidden when signed out", () => {
    const { client } = makeClient(makeState({ me: null }));
    renderWith(client, <FollowButton penName="moth" />);
    expect(screen.queryByRole("button", { name: /follow/i })).toBeNull();
  });

  it("is hidden for my own pen name", () => {
    const { client } = makeClient(makeState());
    renderWith(client, <FollowButton penName="wren" />);
    expect(screen.queryByRole("button", { name: /follow/i })).toBeNull();
  });

  it("toasts mapped quiet copy on a coded rejection, never the error message", async () => {
    const toggleFollow = vi.fn(async () => {
      throw new StitchedError("not-allowed", "internal detail that stays hidden");
    });
    const { client } = makeClient(makeState(), toggleFollow);
    renderWith(client, <FollowButton penName="moth" />);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "follow" }));

    expect(await screen.findByText("that isn't allowed here.")).toBeTruthy();
    expect(screen.queryByText(/internal detail/)).toBeNull();
  });

  it("toasts a quiet fallback on an unknown rejection, never the error message", async () => {
    const toggleFollow = vi.fn(async () => {
      throw new Error("boom with secrets");
    });
    const { client } = makeClient(makeState(), toggleFollow);
    renderWith(client, <FollowButton penName="moth" />);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "follow" }));

    expect(await screen.findByText("something went wrong. try again.")).toBeTruthy();
    expect(screen.queryByText(/boom with secrets/)).toBeNull();
  });
});
