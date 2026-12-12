import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ThreadPage } from "./thread-page";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const NOW = "2026-12-11T12:00:00.000Z";

const thread: Thread = {
  id: "t-1",
  form: "fragment",
  title: "A ready thread",
  seed: null,
  tags: [],
  lang: "en",
  dailyLineId: null,
  dailyLineHead: null,
  createdAt: NOW,
  knottedAt: null,
  keptByMe: false,
  stitches: [
    {
      id: "s1",
      threadId: "t-1",
      hand: "hand-1",
      signature: "anonymous",
      penName: null,
      isMine: false,
      text: "Words that are here.",
      createdAt: NOW,
    },
  ],
};

const me: Me = {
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
};

function makeState(partial: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me,
    threads: [thread],
    notifications: [],
    seed: "tide",
    now: NOW,
    readLanguages: [],
    ...partial,
  };
}

function renderPage(state: ClientState, id: string) {
  const client: StitchedClient = {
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
    openThread: vi.fn(),
    addStitch: vi.fn(),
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
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <ThreadPage id={id} />
      </Toaster>
    </StitchedProvider>,
  );
}

afterEach(() => {
  cleanup();
  document.title = "Stitched Thoughts";
  window.history.pushState(null, "", "/");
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
});

describe("ThreadPage readiness", () => {
  it("renders nothing before ready instead of 404ing a missing thread", () => {
    const { container } = renderPage(makeState({ ready: false, threads: [] }), "created-this-session");
    expect(container.textContent).toBe("");
    expect(screen.queryByText(/isn't here/)).toBeNull();
  });

  it("404s once ready when the thread is truly absent, titled for the thread not-found", () => {
    expect(() => renderPage(makeState({ threads: [] }), "nope")).toThrow("NEXT_NOT_FOUND");
    expect(document.title).toBe("this thread isn't here · stitched thoughts");
  });

  it("renders the thread once ready", () => {
    renderPage(makeState(), "t-1");
    expect(screen.getByRole("heading", { name: "A ready thread" })).toBeTruthy();
  });

  it("focuses the composer when landing on the add hash, ready to write", () => {
    window.history.pushState(null, "", "/t/t-1#" + "add");
    renderPage(makeState(), "t-1");
    const composer = screen.getByLabelText("add a stitch");
    expect(document.activeElement).toBe(composer);
  });

  it("does not focus the composer without the add hash", () => {
    renderPage(makeState(), "t-1");
    const composer = screen.getByLabelText("add a stitch");
    expect(document.activeElement).not.toBe(composer);
  });

  it("code#9: an ambient snapshot commit after landing does not re-scroll or steal focus back", () => {
    window.history.pushState(null, "", "/t/t-1?next");
    let state = makeState();
    const listeners = new Set<() => void>();
    const emit = () => {
      for (const listener of listeners) {
        listener();
      }
    };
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
      openThread: vi.fn(async () => thread),
      addStitch: vi.fn(async () => thread.stitches[0]),
      knot: vi.fn(async () => {}),
      invite: vi.fn(async () => {}),
      toggleKeep: vi.fn(async () => {}),
      toggleFollow: vi.fn(async () => {}),
      block: vi.fn(async () => {}),
      report: vi.fn(async () => {}),
      markNotificationsRead: vi.fn(async () => {}),
      saveDraft: vi.fn(async () => {}),
      discardDraft: vi.fn(async () => {}),
      setHandMark: vi.fn(async () => {}),
      search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
      suggestTags: vi.fn(async () => []),
      setReadLanguages: vi.fn(async () => {}),
      getMyStats: vi.fn(async () => ({ threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 })),
    };
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <ThreadPage id="t-1" />
        </Toaster>
      </StitchedProvider>,
    );

    const composer = screen.getByLabelText("add a stitch") as HTMLElement;
    const scroll = vi.fn();
    composer.scrollIntoView = scroll as typeof composer.scrollIntoView;
    expect(document.activeElement).toBe(composer);

    /* The reader clicks back into the thread; an ambient stitch then
       rebuilds the snapshot (fresh thread object, same id). */
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).not.toBe(composer);
    const arrived: Thread = {
      ...thread,
      stitches: [
        ...thread.stitches,
        {
          id: "s2",
          threadId: "t-1",
          hand: "hand-2",
          signature: "anonymous",
          penName: null,
          isMine: false,
          text: "A later stitch arrives while reading.",
          createdAt: NOW,
        },
      ],
    };
    state = { ...state, threads: [arrived] };
    act(() => {
      emit();
    });

    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(composer);
    expect(screen.getByLabelText("add a stitch")).toBeTruthy();
  });

  it("sets the document title from the thread title, and restores it on unmount", () => {
    const { unmount } = renderPage(makeState(), "t-1");
    expect(document.title).toBe("A ready thread · stitched thoughts");
    unmount();
    expect(document.title).toBe("Stitched Thoughts");
  });

  it("sets the document title from the first words of an untitled thread", () => {
    const untitled: Thread = {
      ...thread,
      id: "t-2",
      title: null,
      stitches: [
        {
          ...thread.stitches[0],
          id: "s-u1",
          threadId: "t-2",
          text: "the harbour lights were still on",
        },
      ],
    };
    renderPage(makeState({ threads: [untitled] }), "t-2");
    expect(document.title).toBe("the harbour lights were still on · stitched thoughts");
  });
});
