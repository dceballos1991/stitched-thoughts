import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState, Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ThreadPage } from "./thread-page";

const notFoundCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => window.location.pathname,
  // Records instead of throwing: the thread hook answers async, so
  // the boundary throw would land as an unhandled error after the
  // assertion point. Title + this call are the observable contract.
  notFound: () => {
    notFoundCalls.count += 1;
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
      parentStitchId: null,
      hand: "hand-1",
      signature: "anonymous",
      penName: null,
      isMine: false,
      text: "Words that are here.",
      createdAt: NOW,
    },
  ],
  strands: [{ endStitchId: "s1", length: 1, knotted: false }],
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

// Plan 14b step 2: the shared fake harness over a caller-held state;
// the page reads the thread through useThread/fetchThread.
function renderPage(state: ClientState, id: string) {
  const client = makeFakeStitchedClient(state);
  return {
    client,
    ...render(
      <StitchedProvider client={client}>
        <Toaster>
          <ThreadPage id={id} />
        </Toaster>
      </StitchedProvider>,
    ),
  };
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
  it("stands in the thread shell before the thread loads instead of 404ing a missing thread", async () => {
    renderPage(makeState({ ready: false, threads: [] }), "created-this-session");
    // w5-perf: the shell is delayed 150 ms so a warm arrival never
    // flashes it; with nothing known it still stands in (no 404, no
    // loading line) once real waiting has happened.
    expect(document.querySelector('[data-shell="thread"]')).toBeNull();
    await waitFor(() => {
      expect(document.querySelector('[data-shell="thread"]')).toBeTruthy();
    });
    expect(screen.queryByText("loading.")).toBeNull();
    expect(screen.queryByText(/isn't here/)).toBeNull();
  });

  it("renders from the snapshot without a loading line while the hook fetch is still pending (perf-nav P2)", () => {
    const client = makeFakeStitchedClient(makeState({ ready: false }));
    client.fetchThread = () => new Promise<Thread | null>(() => {});
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <ThreadPage id="t-1" />
        </Toaster>
      </StitchedProvider>,
    );
    expect(screen.getByRole("heading", { name: "A ready thread" })).toBeTruthy();
    expect(screen.getByText("Words that are here.")).toBeTruthy();
    expect(screen.queryByText("loading.")).toBeNull();
    expect(document.querySelector('[data-shell="thread"]')).toBeNull();
  });

  it("404s once loaded when the thread is truly absent, titled for the thread not-found", async () => {
    renderPage(makeState({ threads: [] }), "nope");
    await waitFor(() => {
      expect(document.title).toBe("this thread isn't here · stitched thoughts");
    });
    expect(notFoundCalls.count).toBeGreaterThan(0);
  });

  it("renders the thread once loaded", async () => {
    renderPage(makeState(), "t-1");
    expect(await screen.findByRole("heading", { name: "A ready thread" })).toBeTruthy();
  });

  it("focuses the composer when landing on the add hash, ready to write", async () => {
    window.history.pushState(null, "", "/t/t-1#" + "add");
    renderPage(makeState(), "t-1");
    const composer = await screen.findByLabelText("add a stitch");
    await waitFor(() => expect(document.activeElement).toBe(composer));
  });

  it("does not focus the composer without the add hash", async () => {
    renderPage(makeState(), "t-1");
    const composer = await screen.findByLabelText("add a stitch");
    expect(document.activeElement).not.toBe(composer);
  });

  it("code#9: an ambient snapshot commit after landing does not re-scroll or steal focus back", async () => {
    window.history.pushState(null, "", "/t/t-1?next");
    const { client } = renderPage(makeState(), "t-1");

    const composer = (await screen.findByLabelText("add a stitch")) as HTMLElement;
    const scroll = vi.fn();
    composer.scrollIntoView = scroll as typeof composer.scrollIntoView;
    await waitFor(() => expect(document.activeElement).toBe(composer));

    /* The reader clicks back into the thread; an ambient commit (a
       keep toggle rebuilds the client snapshot) lands while reading. */
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).not.toBe(composer);
    await client.toggleKeep("t-1");

    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(composer);
    expect(screen.getByLabelText("add a stitch")).toBeTruthy();
  });

  it("sets the document title from the thread title, and restores it on unmount", async () => {
    const { unmount } = renderPage(makeState(), "t-1");
    await waitFor(() => {
      expect(document.title).toBe("A ready thread · stitched thoughts");
    });
    unmount();
    expect(document.title).toBe("Stitched Thoughts");
  });

  it("sets the document title from the first words of an untitled thread", async () => {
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
      strands: [{ endStitchId: "s-u1", length: 1, knotted: false }],
    };
    renderPage(makeState({ threads: [untitled] }), "t-2");
    await waitFor(() => {
      expect(document.title).toBe("the harbour lights were still on · stitched thoughts");
    });
  });
});
