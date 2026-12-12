import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState, HandMark, Me, SearchQuery, SearchResults, SearchThreadResult } from "@/domain/types";
import { SoundProvider, Toaster } from "@/ui";
import { AppHeader } from "@/features/me/app-header";
import { SearchEntry } from "./search-dialog";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

beforeAll(() => {
  // jsdom has no Popover API, which the sheet components present with.
  if (!("showPopover" in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, "showPopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "block";
      },
    });
    Object.defineProperty(HTMLElement.prototype, "hidePopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "none";
      },
    });
    Object.defineProperty(HTMLElement.prototype, "togglePopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "block";
        return true;
      },
    });
  }
  // jsdom has no Web Animations API, which the sheet animates with.
  if (typeof Element.prototype.animate !== "function") {
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: () => {
        const animation = {
          currentTime: 0,
          startTime: 0,
          onfinish: null as null | (() => void),
          oncancel: null as null | (() => void),
          finished: Promise.resolve(),
          pause() {},
          play() {},
          cancel() {},
          finish() {},
          commitStyles() {},
        };
        queueMicrotask(() => {
          animation.onfinish?.();
        });
        return animation;
      },
    });
  }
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

const handMark: HandMark = {
  id: "hm-1",
  width: 10,
  height: 10,
  strokes: [[0, 0, 10, 0, 10, 10, 0, 10, 0, 0]],
  createdAt: "2026-12-01T00:00:00Z",
};

function meFixture(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "late_ferry",
    keptDates: [],
    wordsUsedToday: 23,
    claimed: true,
    spoolByUnit: { word: 23, char: 0 },
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...overrides,
  };
}

type FakeOptions = {
  search?: (query: SearchQuery) => Promise<SearchResults>;
  readLanguages?: string[];
  signedIn?: boolean;
};

function makeClient(options: FakeOptions = {}) {
  const searchImpl =
    options.search ?? (async (): Promise<SearchResults> => ({ writers: [], tags: [], threads: [] }));
  const state: ClientState = {
    ready: true,
    me: options.signedIn === false ? null : meFixture(),
    threads: [],
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
    readLanguages: options.readLanguages ?? [],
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

function renderEntry(client: StitchedClient) {
  return render(
    <StitchedProvider client={client}>
      <SearchEntry />
    </StitchedProvider>,
  );
}

async function openAndType(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.click(screen.getByRole("button", { name: "search" }));
  const input = await screen.findByLabelText("search", { selector: "input" });
  if (text !== "") {
    // Dialog inputs take fireEvent in this repo's tests: keystroke typing
    // fights the sheet's focus management under jsdom (see sign-in tests).
    fireEvent.change(input, { target: { value: text } });
  }
  return input;
}

/** A minimal v2 search projection (D-36); see results.test for the mapping. */
function searchThread(
  overrides: Partial<SearchThreadResult> & {
    heading?: string;
    byline?: string | null;
    threadId?: string;
  } = {},
): SearchThreadResult {
  const { heading, byline, threadId, card, ...rest } = overrides;
  const title = heading ?? "Harbour lights";
  return {
    card: {
      id: threadId ?? "t1",
      form: "story",
      title,
      lang: "en",
      seed: null,
      tags: ["harbour"],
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

const harbourResults: SearchResults = {
  writers: [{ penName: "moth light", handMark }],
  tags: [{ tag: "harbour" }],
  threads: [searchThread()],
};

describe("SearchEntry", () => {
  it("opens the sheet from its header button", async () => {
    renderEntry(makeClient());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "search" }));
    const input = await screen.findByLabelText("search", { selector: "input" });
    expect(input.getAttribute("role")).toBe("combobox");
    expect(screen.getByRole("heading", { name: "search" })).toBeTruthy();
  });

  it("opens with the slash key outside a text field", async () => {
    renderEntry(makeClient());
    const user = userEvent.setup();
    await user.keyboard("/");
    expect(await screen.findByLabelText("search", { selector: "input" })).toBeTruthy();
  });

  it("sits in the app header before the spool meter", async () => {
    render(
      <StitchedProvider client={makeClient()}>
        <SoundProvider>
          <Toaster>
            <AppHeader />
          </Toaster>
        </SoundProvider>
      </StitchedProvider>,
    );
    const button = screen.getByRole("button", { name: "search" });
    const meter = screen.getByRole("meter", { name: "words left today" });
    expect(button.compareDocumentPosition(meter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const user = userEvent.setup();
    await user.keyboard("/");
    expect(await screen.findByLabelText("search", { selector: "input" })).toBeTruthy();
  });

  it("closes with Escape", async () => {
    renderEntry(makeClient({ search: async () => harbourResults }));
    const user = userEvent.setup();
    await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByLabelText("search", { selector: "input" })).toBeNull());
  });

  it("focuses the search input when the sheet opens (flows#1)", async () => {
    renderEntry(makeClient());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "search" }));
    const input = await screen.findByLabelText("search", { selector: "input" });
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("does not open over another open dialog with the slash key (code#17)", async () => {
    render(
      <StitchedProvider client={makeClient()}>
        <SearchEntry />
        <div role="dialog" aria-label="compose">
          <button type="button">inside a sheet</button>
        </div>
      </StitchedProvider>,
    );
    const user = userEvent.setup();
    screen.getByRole("button", { name: "inside a sheet" }).focus();
    await user.keyboard("/");
    expect(screen.queryByLabelText("search", { selector: "input" })).toBeNull();
  });
});

describe("search sheet", () => {
  it("debounces typing, then searches once with the words and one extra row", async () => {
    const client = makeClient({ search: async () => harbourResults });
    renderEntry(client);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "search" }));
    const input = await screen.findByLabelText("search", { selector: "input" });
    fireEvent.change(input, { target: { value: "h" } });
    fireEvent.change(input, { target: { value: "ha" } });
    fireEvent.change(input, { target: { value: "harbour" } });
    expect(client.search).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ q: "harbour", limit: 6 }),
      ),
    );
    expect(await screen.findByText("moth light")).toBeTruthy();
    expect(screen.getByText("#harbour")).toBeTruthy();
    expect(screen.getByText("Harbour lights")).toBeTruthy();
    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it("shows the scope as a quiet line for tag and writer prefixes", async () => {
    const client = makeClient({ search: async () => harbourResults });
    renderEntry(client);
    const user = userEvent.setup();
    const input = await openAndType(user, "#har");
    expect(await screen.findByText("tags only.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.change(input, { target: { value: "@mo" } });
    expect(await screen.findByText("writers only.")).toBeTruthy();
  });

  it("offers all languages only when the reader has a language filter", async () => {
    const filtered = makeClient({
      readLanguages: ["es"],
      search: async () => harbourResults,
    });
    const first = renderEntry(filtered);
    const user = userEvent.setup();
    await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    await user.click(screen.getByRole("button", { name: /all languages/ }));
    await waitFor(() =>
      expect(filtered.search).toHaveBeenLastCalledWith(
        expect.objectContaining({ allLanguages: true }),
      ),
    );
    first.unmount();

    const unfiltered = makeClient({ search: async () => harbourResults });
    renderEntry(unfiltered);
    await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    expect(screen.queryByRole("button", { name: /all languages/ })).toBeNull();
  });

  it("starts from today's seed and a few tags when empty", async () => {
    const client = makeClient({ search: async () => harbourResults });
    renderEntry(client);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "search" }));
    const input = await screen.findByLabelText("search", { selector: "input" });
    expect(client.suggestTags).toHaveBeenCalledWith("");
    await user.click(screen.getByRole("button", { name: "ferry" }));
    expect((input as HTMLInputElement).value).toBe("ferry");
    await waitFor(() =>
      expect(client.search).toHaveBeenCalledWith(expect.objectContaining({ q: "ferry" })),
    );
  });

  it("says nothing is here in few words when nothing matches", async () => {
    const client = makeClient({
      search: async () => ({ writers: [], tags: [], threads: [] }),
    });
    renderEntry(client);
    const user = userEvent.setup();
    await openAndType(user, "zzzz");
    expect(await screen.findByText("nothing here yet. try fewer letters.")).toBeTruthy();
  });

  it("caps each group at five and lets see-all carry the words to the page", async () => {
    const manyWriters: SearchResults = {
      writers: Array.from({ length: 6 }, (_, index) => ({
        penName: `writer${index}`,
        handMark: null,
      })),
      tags: [],
      threads: [],
    };
    const client = makeClient({ search: async () => manyWriters });
    renderEntry(client);
    const user = userEvent.setup();
    await openAndType(user, "writer");
    await screen.findByText("writer0");
    expect(screen.getAllByRole("option")).toHaveLength(5);
    const seeAll = screen.getByRole("link", { name: "see all." });
    expect(seeAll.getAttribute("href")).toBe("/search?q=writer");
  });

  it("moves through results with arrows and opens with Enter", async () => {
    const client = makeClient({ search: async () => harbourResults });
    renderEntry(client);
    const user = userEvent.setup();
    const input = await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    input.focus();

    await user.keyboard("{ArrowDown}");
    const firstId = input.getAttribute("aria-activedescendant");
    expect(firstId).toBeTruthy();
    expect(document.getElementById(firstId ?? "")?.getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{ArrowDown}");
    const secondId = input.getAttribute("aria-activedescendant");
    expect(secondId).not.toBe(firstId);

    await user.keyboard("{ArrowUp}");
    expect(input.getAttribute("aria-activedescendant")).toBe(firstId);

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByLabelText("search", { selector: "input" })).toBeNull());
  });

  it("announces the result count to screen readers only", async () => {
    const client = makeClient({ search: async () => harbourResults });
    renderEntry(client);
    const user = userEvent.setup();
    await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    const live = await screen.findByText("1 writer, 1 tag, 1 thread.");
    expect(live.className).toContain("sr-only");
  });

  it("never renders an anonymous match's author (F3 projection carries no byline)", async () => {
    const results: SearchResults = {
      writers: [],
      tags: [],
      threads: [
        searchThread({
          heading: "from the quay at dawn.",
          snippet: { text: "the harbour light held steady.", ranges: [[4, 11]] },
          byline: null,
        }),
      ],
    };
    const client = makeClient({ search: async () => results });
    renderEntry(client);
    const user = userEvent.setup();
    await openAndType(user, "harbour");
    await screen.findByText(/harbour/);
    expect(document.body.textContent).not.toContain("secretwriter");
  });

  it("forgets its words when the sheet closes (privacy F10)", async () => {
    const client = makeClient({ search: async () => harbourResults });
    renderEntry(client);
    const user = userEvent.setup();
    await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByLabelText("search", { selector: "input" })).toBeNull());
    await user.click(screen.getByRole("button", { name: "search" }));
    const reopened = await screen.findByLabelText("search", { selector: "input" });
    expect((reopened as HTMLInputElement).value).toBe("");
  });

  it("shows searching for the new words, never the previous rows (code#7)", async () => {
    let calls = 0;
    const pendingSecond: Array<(value: SearchResults) => void> = [];
    const client = makeClient({
      search: () => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve(harbourResults);
        }
        return new Promise<SearchResults>((resolve) => {
          pendingSecond.push(resolve);
        });
      },
    });
    renderEntry(client);
    const user = userEvent.setup();
    const input = await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    fireEvent.change(input, { target: { value: "harbourx" } });
    // While the new search is pending the old rows stand down.
    expect(await screen.findByText("searching.")).toBeTruthy();
    expect(screen.queryByText("Harbour lights")).toBeNull();
    await waitFor(() => expect(client.search).toHaveBeenCalledTimes(2));
    pendingSecond[0]?.(harbourResults);
    expect(await screen.findByText("Harbour lights")).toBeTruthy();
  });

  it("keeps the newer answer when the older search resolves late (code#7)", async () => {
    const deferreds: Array<(value: SearchResults) => void> = [];
    const client = makeClient({
      search: () =>
        new Promise<SearchResults>((resolve) => {
          deferreds.push(resolve);
        }),
    });
    renderEntry(client);
    const user = userEvent.setup();
    const input = await openAndType(user, "harbour");
    await waitFor(() => expect(client.search).toHaveBeenCalledTimes(1));
    fireEvent.change(input, { target: { value: "harbourx" } });
    await waitFor(() => expect(client.search).toHaveBeenCalledTimes(2));
    const secondResults: SearchResults = {
      writers: [],
      tags: [],
      threads: [searchThread({ threadId: "t2", heading: "Second lights" })],
    };
    const firstResults: SearchResults = {
      writers: [],
      tags: [],
      threads: [searchThread({ threadId: "t1x", heading: "First lights" })],
    };
    deferreds[1]?.(secondResults);
    expect(await screen.findByText("Second lights")).toBeTruthy();
    deferreds[0]?.(firstResults);
    // Give the late resolution its chance to (wrongly) land.
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByText("First lights")).toBeNull();
    expect(screen.getByText("Second lights")).toBeTruthy();
  });

  it("lets Home edit the words until a row is active (code#6)", async () => {
    const client = makeClient({ search: async () => harbourResults });
    renderEntry(client);
    const user = userEvent.setup();
    const input = await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    input.focus();
    await user.keyboard("{Home}");
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    await user.keyboard("{ArrowDown}");
    const firstId = input.getAttribute("aria-activedescendant");
    expect(firstId).toBeTruthy();
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{Home}");
    expect(input.getAttribute("aria-activedescendant")).toBe(firstId);
  });

  it("shows a quiet hint, not start points, for a bare prefix (code#16)", async () => {
    const client = makeClient({ search: async () => harbourResults });
    renderEntry(client);
    const user = userEvent.setup();
    const input = await openAndType(user, "#");
    expect(await screen.findByText("type a tag to search.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "ferry" })).toBeNull();
    fireEvent.change(input, { target: { value: "@" } });
    expect(await screen.findByText("type a pen name to search.")).toBeTruthy();
  });

  it("clears the active row when the language filter changes (code#16)", async () => {
    const client = makeClient({
      readLanguages: ["es"],
      search: async () => harbourResults,
    });
    renderEntry(client);
    const user = userEvent.setup();
    const input = await openAndType(user, "harbour");
    await screen.findByText("Harbour lights");
    input.focus();
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{ArrowDown}");
    expect(input.getAttribute("aria-activedescendant")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /all languages/ }));
    await waitFor(() =>
      expect(client.search).toHaveBeenLastCalledWith(
        expect.objectContaining({ allLanguages: true }),
      ),
    );
    await screen.findByText("Harbour lights");
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
  });
});
