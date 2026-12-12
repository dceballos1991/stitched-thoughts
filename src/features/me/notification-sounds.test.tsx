import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Notification } from "@/domain/types";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { pickNotificationKind, useNotificationSounds } from "./notification-sounds";

function setPathname(pathname: string) {
  window.history.pushState(null, "", pathname);
}

const NOW = "2026-12-11T09:00:00.000Z";

function notification(overrides: Partial<Notification> & { id: string }): Notification {
  return {
    kind: "stitched",
    threadId: "t1",
    penName: "heron",
    createdAt: NOW,
    read: false,
    ...overrides,
  };
}

function makeClient(initial: ClientState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const client: StitchedClient = {
    subscribe: (listener) => {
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
  const setState = (next: ClientState) => {
    state = next;
    act(() => {
      for (const listener of listeners) {
        listener();
      }
    });
  };
  return { client, setState };
}

function baseState(overrides: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: null,
    threads: [],
    notifications: [],
    seed: "",
    now: NOW,
    readLanguages: [],
    ...overrides,
  };
}

function Probe() {
  useNotificationSounds();
  return null;
}

let fake: ReturnType<typeof makeFakeSound>;

beforeEach(() => {
  fake = makeFakeSound();
  setPathname("/");
});

afterEach(() => {
  cleanup();
});

describe("pickNotificationKind", () => {
  it("resolves a batch by priority stitched > knotted > invited", () => {
    expect(
      pickNotificationKind(
        [
          notification({ id: "a", kind: "invited" }),
          notification({ id: "b", kind: "knotted" }),
          notification({ id: "c", kind: "stitched" }),
        ],
        null,
      ),
    ).toBe("stitched");
    expect(
      pickNotificationKind(
        [notification({ id: "a", kind: "invited" }), notification({ id: "b", kind: "knotted" })],
        null,
      ),
    ).toBe("knotted");
    expect(pickNotificationKind([notification({ id: "a", kind: "invited" })], null)).toBe("invited");
  });

  it("drops read arrivals and the thread on screen", () => {
    expect(pickNotificationKind([notification({ id: "a", read: true })], null)).toBeNull();
    expect(pickNotificationKind([notification({ id: "a", threadId: "t9" })], "t9")).toBeNull();
    expect(
      pickNotificationKind(
        [notification({ id: "a", threadId: "t9" }), notification({ id: "b", threadId: "t2", kind: "invited" })],
        "t9",
      ),
    ).toBe("invited");
  });
});

describe("useNotificationSounds", () => {
  it("stays silent on the first ready snapshot, then sounds for new arrivals", () => {
    const { client, setState } = makeClient(
      baseState({ notifications: [notification({ id: "n1" })] }),
    );
    render(
      <StitchedProvider client={client}>
        <FakeSoundProvider api={fake.api}>
          <Probe />
        </FakeSoundProvider>
      </StitchedProvider>,
    );
    expect(fake.names()).toEqual([]);

    setState(
      baseState({
        notifications: [notification({ id: "n1" }), notification({ id: "n2", kind: "knotted", threadId: "t2" })],
      }),
    );
    expect(fake.names()).toEqual(["notify.knotted"]);
    expect(fake.events).toEqual(["thread-knotted"]);

    /* A mixed batch coalesces to the highest priority only. */
    setState(
      baseState({
        notifications: [
          notification({ id: "n1" }),
          notification({ id: "n2", kind: "knotted", threadId: "t2" }),
          notification({ id: "n3", kind: "invited", threadId: "t3" }),
          notification({ id: "n4", kind: "stitched", threadId: "t4" }),
        ],
      }),
    );
    expect(fake.names()).toEqual(["notify.knotted", "notify.stitched"]);
    expect(fake.events).toEqual(["thread-knotted"]);

    /* Arriving read is not news. */
    setState(
      baseState({
        notifications: [
          notification({ id: "n1" }),
          notification({ id: "n2", kind: "knotted", threadId: "t2" }),
          notification({ id: "n3", kind: "invited", threadId: "t3" }),
          notification({ id: "n4", kind: "stitched", threadId: "t4" }),
          notification({ id: "n5", threadId: "t5", read: true }),
        ],
      }),
    );
    expect(fake.names()).toEqual(["notify.knotted", "notify.stitched"]);
  });

  it("waits for the first ready snapshot before taking its baseline", () => {
    const { client, setState } = makeClient(
      baseState({ ready: false, notifications: [notification({ id: "n1" })] }),
    );
    render(
      <StitchedProvider client={client}>
        <FakeSoundProvider api={fake.api}>
          <Probe />
        </FakeSoundProvider>
      </StitchedProvider>,
    );
    setState(baseState({ ready: true, notifications: [notification({ id: "n1" })] }));
    expect(fake.names()).toEqual([]);

    setState(
      baseState({
        ready: true,
        notifications: [notification({ id: "n1" }), notification({ id: "n2", threadId: "t2" })],
      }),
    );
    expect(fake.names()).toEqual(["notify.stitched"]);
  });

  it("is silent for the thread currently open on /t/<id>", () => {
    setPathname("/t/t-open");
    const { client, setState } = makeClient(baseState());
    render(
      <StitchedProvider client={client}>
        <FakeSoundProvider api={fake.api}>
          <Probe />
        </FakeSoundProvider>
      </StitchedProvider>,
    );

    setState(baseState({ notifications: [notification({ id: "n1", threadId: "t-open" })] }));
    expect(fake.names()).toEqual([]);
    expect(fake.events).toEqual([]);

    setState(
      baseState({
        notifications: [
          notification({ id: "n1", threadId: "t-open" }),
          notification({ id: "n2", threadId: "t-other" }),
        ],
      }),
    );
    expect(fake.names()).toEqual(["notify.stitched"]);
  });
});
