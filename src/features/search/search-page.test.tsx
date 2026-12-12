import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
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
      strands: byline ? [{ endStitchId: "matched-1", length: 1, knotted: false }] : [],
      strandCount: byline ? 1 : 0,
      defaultStrandEndId: byline ? "matched-1" : null,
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
              parentStitchId: null,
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
  // Plan 14b step 2: the shared fake harness; search stays the
  // injected implementation under test.
  const state: ClientState = {
    ready: true,
    me: null,
    threads: [],
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
    readLanguages: [],
  };
  const client = makeFakeStitchedClient(state);
  client.search = vi.fn(searchImpl);
  client.suggestTags = vi.fn(async () => ["harbour", "night train"]);
  client.getMyStats = vi.fn(async () => ({
    threadsStitched: 0,
    keptCount: 0,
    anonymousStitches: 0,
    namedStitches: 0,
  }));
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
  it("shows the words from the address in full, strips them, and sends no client limit (plan 14b)", async () => {
    const pool = poolThreads(25);
    const replaceState = vi.spyOn(window.history, "replaceState");
    const client = makeClient(async () => {
      // Server default cap (plan 07): 20 per group, no client limit.
      return { writers: [], tags: [], threads: pool.slice(0, 20) };
    });
    renderPage(client);
    const input = await screen.findByLabelText("search", { selector: "input" });
    expect((input as HTMLInputElement).value).toBe("ferry");
    expect(await screen.findByText("thread 1")).toBeTruthy();
    await waitFor(() => expect(client.search).toHaveBeenCalledWith({ q: "ferry", allLanguages: false }));
    expect(screen.getAllByRole("option")).toHaveLength(20);
    // Entry words are read into memory, then stripped from the address.
    expect(replaceState).toHaveBeenCalledWith(null, "", "/search");
    expect(window.location.search).not.toContain("ferry");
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

  it("never puts typed words in the address, even on submit (F10, plan 14b)", async () => {
    nav.params = new URLSearchParams();
    const client = makeClient(async () => ({ writers: [], tags: [], threads: [] }));
    renderPage(client);
    const input = await screen.findByLabelText("search", { selector: "input" });
    const user = userEvent.setup();
    await user.type(input, "night");
    await user.keyboard("{Enter}");
    // Typing and submitting stay in the POST body; the router never
    // writes the words into the address.
    expect(nav.replace).not.toHaveBeenCalled();
    expect(nav.push).not.toHaveBeenCalled();
    expect(window.location.search).not.toContain("night");
  });
});
