import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState, Me, PublicStats, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ProfilePage } from "./profile";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

afterEach(() => {
  cleanup();
  document.title = "Stitched Thoughts";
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

function stitch(
  partial: Partial<Thread["stitches"][number]> & { id: string },
): Thread["stitches"][number] {
  return {
    threadId: "t",
    hand: "h-moth",
    signature: "named",
    penName: "moth",
    isMine: false,
    text: "A stitch.",
    createdAt: NOW,
    ...partial,
  };
}

function makeThread(id: string, partial: Partial<Thread> = {}): Thread {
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
    stitches: [stitch({ id: `${id}-s1`, threadId: id, text: "Moth opens here." })],
    ...partial,
  };
}

function makeClient(initial: ClientState, publicStats?: Record<string, PublicStats>) {
  let state = initial;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const toggleFollow = vi.fn(async (penName: string) => {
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
    // Per-profile fetch (privacy F7): one writer at a time.
    getPublicStats: vi.fn(async (penName: string) => publicStats?.[penName] ?? null),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({ threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 })),
  };
  return { client, toggleFollow };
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

function renderPage(client: StitchedClient, penName: string) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <ProfilePage penName={penName} />
      </Toaster>
    </StitchedProvider>,
  );
}

describe("ProfilePage", () => {
  it("shows the pen name in display serif, no public counts, follow, and named threads newest first", async () => {
    const older = makeThread("t1", {
      title: "Older thread",
      stitches: [
        stitch({ id: "t1-s1", threadId: "t1", text: "Moth opens the older thread.", createdAt: "2026-12-08T09:00:00" }),
        stitch({ id: "t1-s2", threadId: "t1", text: "Moth adds a second named stitch.", createdAt: "2026-12-08T10:00:00" }),
      ],
    });
    const newer = makeThread("t2", {
      title: "Newer thread",
      stitches: [
        stitch({ id: "t2-s1", threadId: "t2", text: "Moth opens the newer thread.", createdAt: "2026-12-10T09:00:00" }),
        stitch({
          id: "t2-s2",
          threadId: "t2",
          hand: "h-anon",
          signature: "anonymous",
          penName: null,
          text: "An anonymous hand answers.",
          createdAt: "2026-12-10T10:00:00",
        }),
      ],
    });
    const { client, toggleFollow } = makeClient(makeState({ threads: [older, newer] }));
    renderPage(client, "moth");

    const heading = screen.getByRole("heading", { name: "moth" });
    expect(heading.className).toContain("font-serif");
    expect(heading.className).toContain("text-display");

    expect(screen.queryByText(/named stitches ·/)).toBeNull();
    expect(screen.queryByText(/\d+ named stitch/)).toBeNull();

    const threadHeadings = screen
      .getAllByRole("heading")
      .map((element) => element.textContent)
      .filter((text) => text !== "moth");
    expect(threadHeadings).toEqual(["Newer thread", "Older thread"]);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "follow" }));
    expect(toggleFollow).toHaveBeenCalledWith("moth");
    expect(await screen.findByRole("button", { name: "following" })).toBeTruthy();
  });

  it("never shows anonymous-only work, and shows no counts at all", () => {
    const named = makeThread("t1", {
      title: "Named thread",
      stitches: [
        stitch({ id: "t1-s1", threadId: "t1", text: "Signed with a pen name." }),
        stitch({
          id: "t1-s2",
          threadId: "t1",
          hand: "h-anon",
          signature: "anonymous",
          penName: null,
          text: "Signed with no name.",
          createdAt: "2026-12-10T10:00:00",
        }),
      ],
    });
    const anonymousOnly = makeThread("t2", {
      title: "Anonymous only thread",
      stitches: [
        stitch({
          id: "t2-s1",
          threadId: "t2",
          hand: "h-moth-anon",
          signature: "anonymous",
          penName: null,
          text: "This anonymous stitch stays off the profile.",
          createdAt: "2026-12-11T09:00:00",
        }),
      ],
    });
    const { client } = makeClient(makeState({ threads: [named, anonymousOnly] }));
    renderPage(client, "moth");

    expect(screen.queryByText(/named stitch/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Named thread" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Anonymous only thread" })).toBeNull();
    expect(screen.queryByText(/This anonymous stitch stays off the profile/)).toBeNull();
  });

  it("shows following state for a followed writer", () => {
    const { client } = makeClient(
      makeState({
        me: makeMe({ following: ["moth"] }),
        threads: [makeThread("t1")],
      }),
    );
    renderPage(client, "moth");
    expect(screen.getByRole("button", { name: "following" })).toBeTruthy();
  });

  it("is how others see your named work when it is you, and links to your page", () => {
    const { client } = makeClient(
      makeState({
        me: makeMe({ penName: "moth" }),
        threads: [
          makeThread("t1", {
            stitches: [
              stitch({ id: "t1-s1", threadId: "t1", isMine: true, text: "Mine, signed named." }),
            ],
          }),
        ],
      }),
    );
    renderPage(client, "moth");

    expect(screen.getByText(/this is how others see your named work/)).toBeTruthy();
    const yourPage = screen.getByRole("link", { name: "your page" });
    expect(yourPage.getAttribute("href")).toBe("/me");
    expect(screen.queryByRole("button", { name: /follow/i })).toBeNull();
  });

  it("is quiet when it is me with no named stitches yet", () => {
    const { client } = makeClient(makeState({ me: makeMe({ penName: "moth" }), threads: [] }));
    renderPage(client, "moth");

    expect(screen.getByRole("heading", { name: "moth" })).toBeTruthy();
    expect(screen.queryByText(/0 named stitches · 0 threads/)).toBeNull();
    expect(screen.getByText(/this is how others see your named work/)).toBeTruthy();
    expect(screen.getByText("no named stitches yet.")).toBeTruthy();
  });

  it("shows the profile signed out, without a follow button", () => {
    const { client } = makeClient(makeState({ me: null, threads: [makeThread("t1")] }));
    renderPage(client, "moth");

    expect(screen.getByRole("heading", { name: "moth" })).toBeTruthy();
    expect(screen.queryByText(/1 named stitch · 1 thread/)).toBeNull();
    expect(screen.queryByRole("button", { name: /follow/i })).toBeNull();
  });

  it("404s once ready when the pen name has no named stitches, titled for the writer not-found", () => {
    const { client } = makeClient(makeState({ threads: [makeThread("t1")] }));
    expect(() => renderPage(client, "ghost")).toThrow("NEXT_NOT_FOUND");
    expect(document.title).toBe("this pen name isn't here · stitched thoughts");
  });

  it("renders nothing before ready instead of 404ing", () => {
    const { client } = makeClient(makeState({ ready: false, threads: [] }));
    const { container } = renderPage(client, "moth");
    expect(container.textContent).toBe("");
  });

  it("appears when the client becomes ready after first rendering nothing", () => {
    const notReady = makeClient(makeState({ ready: false, threads: [makeThread("t1")] }));
    const { rerender } = renderPage(notReady.client, "moth");
    expect(screen.queryByRole("heading", { name: "moth" })).toBeNull();
    const ready = makeClient(makeState({ threads: [makeThread("t1")] }));
    rerender(
      <StitchedProvider client={ready.client}>
        <Toaster>
          <ProfilePage penName="moth" />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByRole("heading", { name: "moth" })).toBeTruthy();
  });

  it("shows the large hand mark specimen under the pen name when the writer has one", () => {
    const mark = {
      id: "moth-mark",
      width: 200,
      height: 70,
      strokes: [[10, 10, 60, 10, 60, 40, 10, 40]],
      createdAt: NOW,
    };
    const thread = makeThread("t1", {
      stitches: [stitch({ id: "t1-s1", threadId: "t1", handMark: mark, text: "Signed in ink." })],
    });
    const { client } = makeClient(makeState({ threads: [thread] }));
    renderPage(client, "moth");
    const img = screen.getByRole("img", { name: "moth's hand mark" });
    expect(img.getAttribute("class")).toContain("w-48");
  });

  it("shows no specimen when the writer has no hand mark", () => {
    const { client } = makeClient(makeState({ threads: [makeThread("t1")] }));
    renderPage(client, "moth");
    expect(screen.queryByRole("img", { name: "moth's hand mark" })).toBeNull();
  });

  it("shows the quiet snapshot line under the pen name, dated by its title", async () => {
    const { client } = makeClient(makeState({ threads: [makeThread("t1")] }), {
      moth: { threadsStitched: 14, keptCount: 31, asOf: "2026-12-11" },
    });
    renderPage(client, "moth");
    const heading = screen.getByRole("heading", { name: "moth" });
    // Fetched per profile (privacy F7), so the line arrives async.
    const line = await screen.findByText("14 threads stitched · kept 31 times");
    expect(line.getAttribute("title")).toBe("as of 2026-12-11");
    expect(heading.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(client.getPublicStats).toHaveBeenCalledWith("moth");
  });

  it("uses singulars in the snapshot line", async () => {
    const { client } = makeClient(makeState({ threads: [makeThread("t1")] }), {
      moth: { threadsStitched: 1, keptCount: 1, asOf: "2026-12-10" },
    });
    renderPage(client, "moth");
    expect(await screen.findByText("1 thread stitched · kept 1 time")).toBeTruthy();
  });

  it("hides a zero half of the snapshot line", async () => {
    const threadsOnly = makeClient(makeState({ threads: [makeThread("t1")] }), {
      moth: { threadsStitched: 2, keptCount: 0, asOf: "2026-12-11" },
    });
    const first = renderPage(threadsOnly.client, "moth");
    expect(await screen.findByText("2 threads stitched")).toBeTruthy();
    expect(screen.queryByText(/kept \d+ times?/)).toBeNull();
    first.unmount();

    const keptOnly = makeClient(makeState({ threads: [makeThread("t1")] }), {
      moth: { threadsStitched: 0, keptCount: 3, asOf: "2026-12-11" },
    });
    renderPage(keptOnly.client, "moth");
    expect(await screen.findByText("kept 3 times")).toBeTruthy();
    expect(screen.queryByText(/threads? stitched/)).toBeNull();
  });

  it("hides the snapshot line at zero, and without a snapshot", async () => {
    const zero = makeClient(makeState({ threads: [makeThread("t1")] }), {
      moth: { threadsStitched: 0, keptCount: 0, asOf: "2026-12-11" },
    });
    const first = renderPage(zero.client, "moth");
    // The fetch resolves (to zeros that hide, or null); either way no line.
    await waitFor(() => expect(zero.client.getPublicStats).toHaveBeenCalledWith("moth"));
    expect(screen.queryByText(/threads? stitched/)).toBeNull();
    expect(screen.queryByText(/kept \d+ times?/)).toBeNull();
    first.unmount();

    const bare = makeClient(makeState({ threads: [makeThread("t1")] }));
    renderPage(bare.client, "moth");
    expect(screen.queryByText(/threads? stitched/)).toBeNull();
    expect(screen.queryByText(/kept \d+ times?/)).toBeNull();
  });
});
