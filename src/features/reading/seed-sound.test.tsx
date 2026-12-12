import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import { localDate } from "@/domain/rules";
import type { ClientState } from "@/domain/types";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { SeedStrip } from "./seed-strip";

const NOW = "2026-12-11T09:00:00.000Z";

function makeClient(): StitchedClient {
  const state: ClientState = {
    ready: true,
    me: null,
    threads: [],
    notifications: [],
    seed: "harbour",
    readLanguages: [],
    now: NOW,
  };
  return {
    subscribe: () => () => {},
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
    toggleFollow: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
    setHandMark: vi.fn(async () => {}),
    search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({ threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 })),
  };
}

let fake: ReturnType<typeof makeFakeSound>;

beforeEach(() => {
  fake = makeFakeSound();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

function renderStrip() {
  return render(
    <StitchedProvider client={makeClient()}>
      <FakeSoundProvider api={fake.api}>
        <SeedStrip />
      </FakeSoundProvider>
    </StitchedProvider>,
  );
}

describe("seed.reveal", () => {
  it("plays the first time the strip shows on a local day, and remembers the date", () => {
    const first = renderStrip();
    expect(fake.names()).toEqual(["seed.reveal"]);
    expect(localStorage.getItem("st-seed-heard")).toBe(localDate(new Date().toISOString()));

    first.unmount();
    renderStrip();
    expect(fake.names()).toEqual(["seed.reveal"]);
  });

  it("stays silent when the strip was already heard today", () => {
    localStorage.setItem("st-seed-heard", localDate(new Date().toISOString()));
    renderStrip();
    expect(fake.names()).toEqual([]);
  });

  it("does not burn the heard flag when the play is dropped, and replays on the first gesture", () => {
    vi.mocked(fake.api.play).mockImplementationOnce(() => false);
    const first = renderStrip();
    expect(localStorage.getItem("st-seed-heard")).toBeNull();

    window.dispatchEvent(new Event("pointerdown"));
    expect(fake.names()).toEqual(["seed.reveal"]);
    expect(localStorage.getItem("st-seed-heard")).toBe(localDate(new Date().toISOString()));

    window.dispatchEvent(new Event("pointerdown"));
    expect(fake.names()).toEqual(["seed.reveal"]);
    first.unmount();
  });
});
