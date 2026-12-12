import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FeedCard, Me, Thread } from "@/domain/types";
import type { PollResponse } from "@/lib/notifications/poll-service";
import {
  StitchedProvider,
  useFeedPage,
  useNotificationsPage,
  useProfilePage,
  useSignInGate,
  useThread,
} from "./provider";
import { createMemoryDraftStore } from "./draft-store";
import {
  makeHttpClient,
  type HttpStitchedClient,
  type HttpTransport,
} from "./http-client";

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "writer-a",
    penName: "marrow",
    claimed: true,
    keptDates: [],
    spoolByUnit: { word: 0, char: 0 },
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...overrides,
  };
}

function makeCard(id: string): FeedCard {
  return {
    id,
    form: "fragment",
    title: null,
    lang: "en",
    seed: null,
    tags: [],
    dailyLineId: null,
    dailyLineHead: null,
    strands: [],
    strandCount: 1,
    defaultStrandEndId: null,
    stitchCount: 1,
    wordCount: 3,
    charCount: 0,
    handCount: 1,
    knottedAt: null,
    lastStitchAt: "2026-06-10T11:00:00.000Z",
    lastSnippet: "the harbour at dawn",
    openingSnippet: "the harbour at dawn",
    bucket: "just-opened",
    visibleStitches: [],
  };
}

function makeThread(): Thread {
  return {
    id: "thread-1",
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-06-10T11:00:00.000Z",
    knottedAt: null,
    keptByMe: false,
    stitches: [
      {
        id: "stitch-1",
        threadId: "thread-1",
        parentStitchId: null,
        hand: "hand-1",
        signature: "named",
        penName: "marrow",
        isMine: true,
        text: "the harbour at dawn",
        createdAt: "2026-06-10T11:00:00.000Z",
      },
    ],
    strands: [{ endStitchId: "stitch-1", length: 1, knotted: false }],
  };
}

type State = {
  me: Me | null;
  poll: PollResponse;
  feedCalls: string[];
  failFirstFeed?: boolean;
};

function makeTransport(state: State): HttpTransport {
  return {
    fetchFeedPage: async (_kind, cursor) => {
      state.feedCalls.push(cursor ?? "first");
      if (state.failFirstFeed && cursor === undefined) {
        throw new Error("flaky");
      }
      return cursor === undefined
        ? { cards: [makeCard("card-1")], nextCursor: "page-2" }
        : { cards: [makeCard("card-2")], nextCursor: null };
    },
    fetchThread: async (id) => (id === "thread-1" ? makeThread() : null),
    fetchProfilePage: async (penName, cursor) => ({
      profile: {
        penName,
        isMe: false,
        isFollowing: false,
        threads: [makeCard(cursor === undefined ? "prof-1" : "prof-2")],
        namedStitchCount: 2,
        handMark: null,
        publicStats: { threadsStitched: 1, keptCount: 2, asOf: "2026-06-10" },
      },
      nextCursor: cursor === undefined ? "prof-page-2" : null,
    }),
    getInviteCandidates: async () => [],
    fetchSeed: async () => ({ word: "marrow", gloss: null }),
    fetchSentInvites: async () => [],
    getMyStats: async () => ({
      threadsStitched: 0,
      keptCount: 0,
      anonymousStitches: null,
      namedStitches: 0,
    }),
    getMeState: async () => (state.me === null ? null : { me: state.me, sentInvites: [] }),
    search: async () => ({ writers: [], tags: [], threads: [] }),
    suggestTags: async () => [],
    openThread: async () => makeThread(),
    addStitch: async () => {
      throw new Error("unused");
    },
    knot: async () => undefined,
    invite: async () => undefined,
    toggleKeep: async () => undefined,
    toggleFollow: async () => undefined,
    block: async () => undefined,
    report: async () => undefined,
    markNotificationsRead: async () => undefined,
    markThreadRead: async () => undefined,
    setReadLanguages: async () => undefined,
    setHandMark: async () => undefined,
    claimPenName: async () => undefined,
    checkPenNameAvailability: async () => ({ available: true }),
    requestMagicLink: async () => undefined,
    signOut: async () => undefined,
    signOutEverywhere: async () => undefined,
    pollOnce: async (cursor) => {
      if (cursor === null) return state.poll;
      return {
        cursor: null,
        nextCursor: null,
        notifications: [
          {
            id: "notif-old",
            kind: "invited" as const,
            threadId: "thread-9",
            actorPenName: "sabel",
            stitchId: null,
            stitchLead: null,
            threadLabel: "older thread",
            colorSeq: null,
            createdAt: "2026-06-09T11:00:00.000Z",
            read: true,
          },
        ],
        yourMove: [],
        unreadCount: 0,
      };
    },
  };
}

const clients: HttpStitchedClient[] = [];

function setup(state: State): HttpStitchedClient {
  const client = makeHttpClient({
    transport: makeTransport(state),
    draftStore: createMemoryDraftStore(),
    autoStart: false,
  });
  clients.push(client);
  return client;
}

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.dispose();
  vi.restoreAllMocks();
});

function FeedProbe() {
  const { status, cards, loadMore, retry } = useFeedPage("open");
  return (
    <div>
      <span data-testid="feed-status">{status}</span>
      <span data-testid="feed-ids">{cards.map((card) => card.id).join(",")}</span>
      <button type="button" onClick={() => void loadMore()}>
        more feed
      </button>
      <button type="button" onClick={() => void retry()}>
        retry feed
      </button>
    </div>
  );
}

function ThreadProbe() {
  const { status, thread } = useThread("thread-1");
  return (
    <span data-testid="thread">
      {status}:{thread?.id ?? "none"}
    </span>
  );
}

function MissingThreadProbe() {
  const { status } = useThread("no-such");
  return <span data-testid="missing-thread">{status}</span>;
}

function ProfileProbe() {
  const { status, profile, loadMore } = useProfilePage("sabel");
  return (
    <div>
      <span data-testid="profile-status">{status}</span>
      <span data-testid="profile-ids">
        {profile?.threads.map((card) => card.id).join(",") ?? "none"}
      </span>
      <button type="button" onClick={() => void loadMore()}>
        more profile
      </button>
    </div>
  );
}

function NotificationsProbe() {
  const { status, rows, loadMore } = useNotificationsPage();
  return (
    <div>
      <span data-testid="notif-status">{status}</span>
      <span data-testid="notif-ids">{rows.map((row) => row.id).join(",")}</span>
      <button type="button" onClick={() => void loadMore()}>
        more bell
      </button>
    </div>
  );
}

function GateProbe() {
  const gate = useSignInGate();
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          void gate.requestSignIn().then((outcome) => {
            document.getElementById("gate-outcome")!.textContent = outcome;
          });
        }}
      >
        ask
      </button>
      <button
        type="button"
        onClick={() => gate.registerSignInOpener(async () => "claimed")}
      >
        register
      </button>
      <button type="button" onClick={() => gate.registerSignInOpener(null)}>
        unregister
      </button>
      <span id="gate-outcome">pending</span>
    </div>
  );
}

describe("paged hooks", () => {
  it("useFeedPage loads the first page and appends on loadMore", async () => {
    const state: State = {
      me: makeMe(),
      poll: { cursor: null, nextCursor: null, notifications: [], yourMove: [], unreadCount: 0 },
      feedCalls: [],
    };
    const client = setup(state);
    render(
      <StitchedProvider client={client}>
        <FeedProbe />
      </StitchedProvider>,
    );
    await act(async () => {
      await client.start();
    });
    await waitFor(() => expect(screen.getByTestId("feed-ids").textContent).toBe("card-1"));
    expect(screen.getByTestId("feed-status").textContent).toBe("ready");
    fireEvent.click(screen.getByRole("button", { name: "more feed" }));
    await waitFor(() =>
      expect(screen.getByTestId("feed-ids").textContent).toBe("card-1,card-2"),
    );
    // The first page may load twice: once signed-out, once when the
    // resolved identity re-keys the hook (S17 reset).
    expect(state.feedCalls[0]).toBe("first");
    expect(state.feedCalls.at(-1)).toBe("page-2");
  });

  it("useFeedPage retry reloads the first page after a first-load error", async () => {
    const state: State = {
      me: makeMe(),
      poll: { cursor: null, nextCursor: null, notifications: [], yourMove: [], unreadCount: 0 },
      feedCalls: [],
      failFirstFeed: true,
    };
    const client = setup(state);
    render(
      <StitchedProvider client={client}>
        <FeedProbe />
      </StitchedProvider>,
    );
    await act(async () => {
      await client.start();
    });
    await waitFor(() => expect(screen.getByTestId("feed-status").textContent).toBe("error"));
    state.failFirstFeed = false;
    fireEvent.click(screen.getByRole("button", { name: "retry feed" }));
    await waitFor(() => expect(screen.getByTestId("feed-ids").textContent).toBe("card-1"));
    expect(screen.getByTestId("feed-status").textContent).toBe("ready");
  });

  it("useThread resolves ready and not-found", async () => {
    const state: State = {
      me: makeMe(),
      poll: { cursor: null, nextCursor: null, notifications: [], yourMove: [], unreadCount: 0 },
      feedCalls: [],
    };
    const client = setup(state);
    render(
      <StitchedProvider client={client}>
        <ThreadProbe />
        <MissingThreadProbe />
      </StitchedProvider>,
    );
    await act(async () => {
      await client.start();
    });
    await waitFor(() =>
      expect(screen.getByTestId("thread").textContent).toBe("ready:thread-1"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("missing-thread").textContent).toBe("not-found"),
    );
  });

  it("useProfilePage loads and appends profile cards", async () => {
    const state: State = {
      me: makeMe(),
      poll: { cursor: null, nextCursor: null, notifications: [], yourMove: [], unreadCount: 0 },
      feedCalls: [],
    };
    const client = setup(state);
    render(
      <StitchedProvider client={client}>
        <ProfileProbe />
      </StitchedProvider>,
    );
    await act(async () => {
      await client.start();
    });
    await waitFor(() => expect(screen.getByTestId("profile-ids").textContent).toBe("prof-1"));
    fireEvent.click(screen.getByRole("button", { name: "more profile" }));
    await waitFor(() =>
      expect(screen.getByTestId("profile-ids").textContent).toBe("prof-1,prof-2"),
    );
  });

  it("useNotificationsPage walks older pages without repeats and follows poll patches", async () => {
    const state: State = {
      me: makeMe(),
      poll: {
        cursor: "cur-1",
        nextCursor: "cur-1",
        notifications: [
          {
            id: "notif-new",
            kind: "stitched",
            threadId: "thread-1",
            actorPenName: "sabel",
            stitchId: "stitch-2",
            stitchLead: "second hands answer",
            threadLabel: "the harbour",
            colorSeq: 2,
            createdAt: "2026-06-10T11:30:00.000Z",
            read: false,
          },
        ],
        yourMove: [],
        unreadCount: 1,
      },
      feedCalls: [],
    };
    const client = setup(state);
    render(
      <StitchedProvider client={client}>
        <NotificationsProbe />
      </StitchedProvider>,
    );
    await act(async () => {
      await client.start();
    });
    await waitFor(() =>
      expect(screen.getByTestId("notif-ids").textContent).toContain("notif-new"),
    );
    fireEvent.click(screen.getByRole("button", { name: "more bell" }));
    await waitFor(() =>
      expect(screen.getByTestId("notif-ids").textContent).toBe("notif-new,notif-old"),
    );
  });
});

describe("useSignInGate", () => {
  it("resolves abandoned with no opener, claimed once registered", async () => {
    const state: State = {
      me: null,
      poll: { cursor: null, nextCursor: null, notifications: [], yourMove: [], unreadCount: 0 },
      feedCalls: [],
    };
    const client = setup(state);
    render(
      <StitchedProvider client={client}>
        <GateProbe />
      </StitchedProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "ask" }));
    await waitFor(() => expect(screen.getByText("abandoned")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "register" }));
    fireEvent.click(screen.getByRole("button", { name: "ask" }));
    await waitFor(() => expect(screen.getByText("claimed")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "unregister" }));
    fireEvent.click(screen.getByRole("button", { name: "ask" }));
    await waitFor(() => {
      expect(document.getElementById("gate-outcome")?.textContent).toBe("abandoned");
    });
  });
});
