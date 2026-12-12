import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState, Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ProfilePage } from "@/features/people/profile";
import { MePage } from "./profile";

// Round 3, decision 8: thread.rank is an opaque ordering signal. It may
// feed the client's ordering, but it is never rendered. These surfaces
// carry ranked threads and assert the sentinel value nowhere reaches the
// DOM — neither as text nor as an attribute.
const RANK_SENTINEL = 987651;

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  usePathname: () => "/",
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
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

const NOW = "2026-12-11T12:00:00";

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "late_ferry",
    keptDates: [],
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...overrides,
  };
}

function rankedThread(id: string, stitches: Thread["stitches"]): Thread {
  return {
    id,
    form: "story",
    title: `Ranked thread ${id}`,
    seed: null,
    tags: ["harbour"],
    lang: "en",
    rank: RANK_SENTINEL,
    createdAt: "2026-12-10T09:00:00",
    knottedAt: null,
    stitches,
  };
}

function makeState(threads: Thread[]): ClientState {
  return {
    ready: true,
    me: makeMe(),
    threads,
    notifications: [],
    seed: "tide",
    now: NOW,
    readLanguages: [],
    publicStatsSnapshot: {
      moth: { threadsStitched: 4, keptCount: 7, asOf: "2026-12-11" },
    },
  };
}

function makeClient(initial: ClientState): StitchedClient {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => initial,
    getServerSnapshot: () => initial,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    openThread: vi.fn(async () => {
      throw new Error("not used");
    }),
    addStitch: vi.fn(async () => {
      throw new Error("not used");
    }),
    knot: vi.fn(async () => {}),
    invite: vi.fn(async () => {}),
    toggleKeep: vi.fn(async () => {}),
    toggleFollow: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
    setHandMark: vi.fn(async () => {}),
    search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({
      threadsStitched: 2,
      keptCount: 3,
      anonymousStitches: 1,
      namedStitches: 2,
    })),
  };
}

function expectNoRank(container: HTMLElement): void {
  expect(container.textContent).not.toContain(String(RANK_SENTINEL));
  expect(container.innerHTML).not.toContain(String(RANK_SENTINEL));
  expect(container.querySelector("[data-rank]")).toBeNull();
}

describe("thread.rank never reaches the DOM", () => {
  it("stays out of the writer profile, stats line and thread cards included", () => {
    const thread = rankedThread("t-ranked", [
      {
        id: "t-ranked-s1",
        threadId: "t-ranked",
        hand: "h-moth",
        signature: "named",
        penName: "moth",
        isMine: false,
        text: "Moth opens a ranked thread about harbour lights.",
        createdAt: "2026-12-10T09:00:00",
      },
    ]);
    const client = makeClient(makeState([thread]));
    const { container } = render(
      <StitchedProvider client={client}>
        <Toaster>
          <ProfilePage penName="moth" />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByText("4 threads stitched · kept 7 times")).toBeTruthy();
    expectNoRank(container);
  });

  it("stays out of /me, private counts and anonymous cards included", () => {
    const thread = rankedThread("t-mine", [
      {
        id: "t-mine-s1",
        threadId: "t-mine",
        hand: "h-mine",
        signature: "anonymous",
        penName: null,
        isMine: true,
        text: "A quiet anonymous stitch in a ranked thread.",
        createdAt: "2026-12-10T09:00:00",
      },
    ]);
    const client = makeClient(makeState([thread]));
    const { container } = render(
      <StitchedProvider client={client}>
        <Toaster>
          <MePage />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByText("your anonymous stitches — only you see these.")).toBeTruthy();
    expectNoRank(container);
  });
});
