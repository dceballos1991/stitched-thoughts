import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState, SearchQuery, SearchResults, SearchThreadResult } from "@/domain/types";
import { SearchPage } from "./search-page";

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  params: new URLSearchParams("q=ferry"),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  usePathname: () => "/search",
  useSearchParams: () => nav.params,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  nav.params = new URLSearchParams("q=ferry");
});

beforeAll(() => {
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
  vi.stubGlobal(
    "matchMedia",
    (query: string) => ({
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
    }),
  );
});

/** A minimal v2 search projection (D-36); see results.test for the mapping. */
function searchThread(
  overrides: Partial<SearchThreadResult> & {
    heading?: string;
    byline?: string | null;
    threadId?: string;
  } = {},
): SearchThreadResult {
  const { heading, byline, threadId, card, ...rest } = overrides;
  const title = heading ?? "the ferry was late again.";
  return {
    card: {
      id: threadId ?? "t1",
      form: "story",
      title,
      lang: "en",
      seed: null,
      tags: [],
      dailyLineId: null,
      dailyLineHead: null,
      stitchCount: 1,
      wordCount: 0,
      charCount: 0,
      handCount: 0,
      knottedAt: null,
      lastStitchAt: "2026-12-10T09:00:00.000Z",
      lastSnippet: null,
      openingSnippet: title,
      bucket: "just-opened",
      visibleStitches: byline
        ? [
            {
              id: "matched-1",
              text: "",
              signature: "named",
              penName: byline,
              isMine: false,
              handMarkId: null,
              colorSeq: 0,
            },
          ]
        : [],
      ...card,
    },
    snippet: null,
    ...(byline ? { matchedStitchId: "matched-1" } : {}),
    ...rest,
  };
}

function poolThreads(count: number): SearchThreadResult[] {
  return Array.from({ length: count }, (_, index) =>
    searchThread({
      threadId: `t${index + 1}`,
      heading: `thread ${index + 1}`,
    }),
  );
}

function makeClient(searchImpl: (query: SearchQuery) => Promise<SearchResults>) {
  const state: ClientState = {
    ready: true,
    me: null,
    threads: [],
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
    readLanguages: [],
  };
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
    openThread: vi.fn(async () => {
      throw new Error("not used");
    }),
    search: vi.fn(searchImpl),
    suggestTags: vi.fn(async () => ["harbour", "night train"]),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({
      threadsStitched: 0,
      keptCount: 0,
      anonymousStitches: 0,
      namedStitches: 0,
    })),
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
  };
  return client;
}

function renderPage(client: StitchedClient) {
  return render(
    <StitchedProvider client={client}>
      <SearchPage />
    </StitchedProvider>,
  );
}

describe("SearchPage", () => {
  it("shows the words from the address in full, then pages by limit", async () => {
    const pool = poolThreads(25);
    const client = makeClient(async (query) => {
      const limit = query.limit ?? 20;
      return { writers: [], tags: [], threads: pool.slice(0, limit) };
    });
    renderPage(client);
    const input = await screen.findByLabelText("search", { selector: "input" });
    expect((input as HTMLInputElement).value).toBe("ferry");
    expect(await screen.findByText("thread 1")).toBeTruthy();
    await waitFor(() => expect(client.search).toHaveBeenCalledWith(expect.objectContaining({ limit: 21 })));
    expect(screen.getAllByRole("option")).toHaveLength(20);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "more." }));
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 41 })));
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(25));
    expect(screen.queryByRole("button", { name: "more." })).toBeNull();
  });

  it("renders only the minimal projection on the page (no rank exists to render, F3/F4)", async () => {
    const client = makeClient(async () => ({
      writers: [],
      tags: [{ tag: "harbour" }],
      threads: [searchThread({ heading: "Harbour lights" })],
    }));
    renderPage(client);
    expect(await screen.findByText("Harbour lights")).toBeTruthy();
  });

  it("lands on a tag search from a tag link's address", async () => {
    nav.params = new URLSearchParams(`q=${encodeURIComponent("#harbour")}`);
    const client = makeClient(async (query) => {
      expect(query.q).toBe("#harbour");
      return {
        writers: [],
        tags: [{ tag: "harbour" }],
        threads: [searchThread({ heading: "Harbour lights" })],
      };
    });
    renderPage(client);
    expect(await screen.findByText("tags only.")).toBeTruthy();
    expect(await screen.findByText("#harbour")).toBeTruthy();
    expect(await screen.findByText("Harbour lights")).toBeTruthy();
    // flows#4: a meta-line tag lands on the threads first, tag row last.
    const threadRow = screen.getByRole("option", { name: /Harbour lights/ });
    const tagRow = screen.getByRole("option", { name: "#harbour" });
    expect(threadRow.compareDocumentPosition(tagRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("starts from the seed and tags with no words, and keeps typed words out of the address (F10)", async () => {
    nav.params = new URLSearchParams();
    const client = makeClient(async () => ({ writers: [], tags: [], threads: [] }));
    renderPage(client);
    const input = await screen.findByLabelText("search", { selector: "input" });
    expect(await screen.findByRole("button", { name: "ferry" })).toBeTruthy();

    const user = userEvent.setup();
    await user.type(input, "night");
    // Typing settles into a search, but never into the URL: terms stay
    // out of history and shared links unless explicitly submitted.
    await waitFor(() => expect(client.search).toHaveBeenCalled());
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("puts the words in the address only on an explicit submit (F10)", async () => {
    nav.params = new URLSearchParams();
    const client = makeClient(async () => ({ writers: [], tags: [], threads: [] }));
    renderPage(client);
    const input = await screen.findByLabelText("search", { selector: "input" });
    const user = userEvent.setup();
    await user.type(input, "night");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(nav.replace).toHaveBeenCalledWith("/search?q=night", { scroll: false }),
    );
  });
});
