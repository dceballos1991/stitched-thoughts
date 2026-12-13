import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState, Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ProfilePage } from "@/features/people/profile";
import { MePage } from "./profile";

// Privacy F4: there is no rank anywhere in a snapshot or search
// payload to render — the ordering signal never leaves the
// client/server boundary. These surfaces render over ordinary threads
// and assert no rank-shaped value reaches the DOM (no data-rank
// attribute, no sentinel text), with public numbers arriving only via
// the per-profile fetch (F7).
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

function rankedThread(id: string, stitches: Thread["stitches"]): Thread {
  const chained = stitches.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: stitches[index - 1]?.id ?? null },
  );
  return {
    id,
    form: "story",
    title: `Ranked thread ${id}`,
    seed: null,
    tags: ["harbour"],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-12-10T09:00:00",
    knottedAt: null,
    keptByMe: false,
    stitches: chained,
    strands: [
      {
        endStitchId: chained[chained.length - 1]?.id ?? "",
        length: chained.length,
        knotted: false,
      },
    ],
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
  };
}

function makeClient(initial: ClientState) {
  // Plan 14b step 2: the shared fake harness (was a hand-rolled
  // literal whose paged-read stubs answered null). The per-profile
  // and own-stats numbers stay test overrides — the privacy line
  // under test reads them, and the sentinel rides the fixture.
  const client = makeFakeStitchedClient(initial);
  client.getPublicStats = vi.fn(async (penName: string) =>
    penName === "moth" ? { threadsStitched: 4, keptCount: 7, asOf: "2026-12-11" } : null,
  );
  client.getMyStats = vi.fn(async () => ({
    threadsStitched: 2,
    keptCount: 3,
    anonymousStitches: 1,
    namedStitches: 2,
  }));
  return client;
}

function expectNoRank(container: HTMLElement): void {
  expect(container.textContent).not.toContain(String(RANK_SENTINEL));
  expect(container.innerHTML).not.toContain(String(RANK_SENTINEL));
  expect(container.querySelector("[data-rank]")).toBeNull();
}

describe("no rank reaches the DOM (privacy F4)", () => {
  it("stays out of the writer profile, stats line and thread cards included", async () => {
    const thread = rankedThread("t-ranked", [
      {
        id: "t-ranked-s1",
        threadId: "t-ranked",
        parentStitchId: null,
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
    // Public numbers arrive from the per-profile fetch (F7), async.
    expect(await screen.findByText("4 threads stitched · kept 7 times")).toBeTruthy();
    expectNoRank(container);
  });

  it("stays out of /me, private counts and anonymous cards included", () => {
    const thread = rankedThread("t-mine", [
      {
        id: "t-mine-s1",
        threadId: "t-mine",
        parentStitchId: null,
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
    expect(screen.getByText("anonymous stitches.")).toBeTruthy();
    expect(screen.getByText("only you see these.")).toBeTruthy();
    expectNoRank(container);
  });
});
