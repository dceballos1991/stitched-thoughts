import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState, HandMark, Me, SearchResults, Stitch, Thread } from "@/domain/types";
import {
  HighlightedText,
  ResultsGroups,
  flatRowIds,
  resultCountText,
  scopeLineFor,
  type TruncatedGroups,
} from "./results";

afterEach(() => {
  cleanup();
});

beforeAll(() => {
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

const RANK = 424242;

const handMark: HandMark = {
  id: "hm-1",
  width: 10,
  height: 10,
  strokes: [
    [0, 0, 10, 0, 10, 10, 0, 10, 0, 0],
  ],
  createdAt: "2026-12-01T00:00:00Z",
};

function stitch(overrides: Partial<Stitch> = {}): Stitch {
  return {
    id: "s1",
    threadId: "t1",
    hand: "h1",
    signature: "named",
    penName: "moth",
    isMine: false,
    text: "warm milk at midnight.",
    createdAt: "2026-12-10T09:00:00",
    ...overrides,
  };
}

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t1",
    form: "story",
    title: null,
    seed: null,
    tags: ["harbour"],
    lang: "en",
    rank: RANK,
    createdAt: "2026-12-10T09:00:00",
    knottedAt: null,
    stitches: [stitch()],
    ...overrides,
  };
}

function fakeClient(me: Me | null = null): StitchedClient {
  const state: ClientState = {
    ready: true,
    me,
    threads: [],
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
    readLanguages: [],
  };
  return {
    subscribe: () => () => {},
    getSnapshot: () => state,
    getServerSnapshot: () => state,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    openThread: vi.fn(async () => {
      throw new Error("not used");
    }),
    search: vi.fn(async (): Promise<SearchResults> => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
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
}

const NO_TRUNCATION: TruncatedGroups = { writers: false, tags: false, threads: false };

function renderGroups(
  results: SearchResults,
  options: {
    variant?: "dialog" | "page";
    truncated?: TruncatedGroups;
    query?: string;
    me?: Me | null;
  } = {},
) {
  return render(
    <StitchedProvider client={fakeClient(options.me ?? null)}>
      <ResultsGroups
        results={results}
        variant={options.variant ?? "page"}
        query={options.query ?? "harbour"}
        truncated={options.truncated ?? NO_TRUNCATION}
        idPrefix="test"
        activeIndex={-1}
        onActivate={() => {}}
      />
    </StitchedProvider>,
  );
}

function meWithBlockedHands(blockedHands: Me["blockedHands"]): Me {
  return {
    id: "me-1",
    penName: "late_ferry",
    keptDates: [],
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands,
  };
}

describe("search result rows", () => {
  it("orders writers, then tags, then threads", () => {
    const { container } = renderGroups({
      writers: [{ penName: "moth", handMark: null }],
      tags: [{ tag: "harbour" }],
      threads: [{ thread: thread({ title: "Harbour lights" }), snippet: null, matchedStitchId: null }],
    });
    const text = container.textContent ?? "";
    const writersAt = text.indexOf("writers");
    const tagsAt = text.indexOf("tags");
    const threadsAt = text.indexOf("threads");
    expect(writersAt).toBeGreaterThanOrEqual(0);
    expect(tagsAt).toBeGreaterThan(writersAt);
    expect(threadsAt).toBeGreaterThan(tagsAt);
  });

  it("never renders thread.rank", () => {
    const { container } = renderGroups({
      writers: [],
      tags: [],
      threads: [{ thread: thread({ title: "Harbour lights" }), snippet: null, matchedStitchId: null }],
    });
    expect(container.textContent).not.toContain(String(RANK));
    expect(document.body.textContent).not.toContain(String(RANK));
  });

  it("shows no byline when the matched stitch is anonymous, even with named stitches in the thread", () => {
    const anonymous = stitch({
      id: "s2",
      hand: "h2",
      signature: "anonymous",
      penName: null,
      text: "the harbour light held steady.",
    });
    const result: SearchResults["threads"][number] = {
      thread: thread({ stitches: [stitch(), anonymous] }),
      snippet: { text: anonymous.text, ranges: [[4, 11]] },
      matchedStitchId: "s2",
    };
    const { container } = renderGroups({ writers: [], tags: [], threads: [result] });
    const row = screen.getByRole("option");
    expect(row.textContent).toContain("harbour");
    expect(row.textContent).not.toContain("moth");
    expect(row.textContent).not.toContain("—");
    expect(row.querySelector("mark")?.textContent).toBe("harbour");
    expect(container.textContent).not.toContain(String(RANK));
  });

  it("shows the pen name only when the matched stitch itself is named", () => {
    const result: SearchResults["threads"][number] = {
      thread: thread(),
      snippet: { text: "warm milk at midnight.", ranges: [[0, 4]] },
      matchedStitchId: "s1",
    };
    renderGroups({ writers: [], tags: [], threads: [result] });
    expect(screen.getByRole("option").textContent).toContain("— moth");
  });

  it("shows no byline when only a title matched, whatever the thread holds", () => {
    const result: SearchResults["threads"][number] = {
      thread: thread({ title: "Harbour lights" }),
      snippet: null,
      matchedStitchId: null,
    };
    renderGroups({ writers: [], tags: [], threads: [result] });
    const row = screen.getByRole("option");
    expect(row.textContent).toContain("Harbour lights");
    expect(row.textContent).not.toContain("moth");
    expect(row.textContent).not.toContain("—");
  });

  it("marks the matched words with a quiet wash, not yellow", () => {
    const { container } = render(
      <HighlightedText text="the harbour light held" ranges={[[4, 11]]} />,
    );
    const mark = container.querySelector("mark");
    expect(mark?.textContent).toBe("harbour");
    expect(mark?.className).toContain("bg-ink-wash");
    expect(mark?.className).not.toContain("yellow");
    expect(container.textContent).toBe("the harbour light held");
  });

  it("links a writer row to the profile with a small hand mark", () => {
    renderGroups({
      writers: [{ penName: "moth light", handMark }],
      tags: [],
      threads: [],
    });
    const row = screen.getByRole("option");
    expect(row.getAttribute("href")).toBe("/w/moth%20light");
    expect(row.textContent).toContain("moth light");
    const mark = screen.getByRole("img", { name: "moth light's hand mark" });
    expect(mark.getAttribute("class")).toContain("w-8");
    expect(mark.getAttribute("class")).not.toContain("w-22");
  });

  it("links a tag row to its tag search without showing any count", () => {
    renderGroups({
      writers: [],
      tags: [{ tag: "harbour" }],
      threads: [],
    });
    const row = screen.getByRole("option");
    expect(row.getAttribute("href")).toBe("/search?q=%23harbour");
    expect(row.textContent).toBe("#harbour");
  });

  it("caps dialog groups at five with a see-all to the page", () => {
    const writers = Array.from({ length: 6 }, (_, index) => ({
      penName: `writer${index}`,
      handMark: null,
    }));
    renderGroups(
      { writers, tags: [], threads: [] },
      { variant: "dialog", truncated: { writers: true, tags: false, threads: false } },
    );
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(5);
    const seeAll = screen.getByRole("link", { name: "see all." });
    expect(seeAll.getAttribute("href")).toBe("/search?q=harbour");
  });

  it("shows every returned row on the page with no see-all", () => {
    const writers = Array.from({ length: 6 }, (_, index) => ({
      penName: `writer${index}`,
      handMark: null,
    }));
    renderGroups({ writers, tags: [], threads: [] }, { variant: "page" });
    expect(screen.getAllByRole("option")).toHaveLength(6);
    expect(screen.queryByRole("link", { name: "see all." })).toBeNull();
  });

  it("keeps option links out of the tab order (code#6)", () => {
    renderGroups({
      writers: [{ penName: "moth", handMark: null }],
      tags: [{ tag: "harbour" }],
      threads: [{ thread: thread({ title: "Harbour lights" }), snippet: null, matchedStitchId: null }],
    });
    for (const option of screen.getAllByRole("option")) {
      expect(option.getAttribute("tabindex")).toBe("-1");
      expect(option.closest('[role="listbox"]')).not.toBeNull();
    }
  });

  it("renders see-all outside the listbox so it stays tabbable (code#6)", () => {
    const writers = Array.from({ length: 6 }, (_, index) => ({
      penName: `writer${index}`,
      handMark: null,
    }));
    renderGroups(
      { writers, tags: [], threads: [] },
      { variant: "dialog", truncated: { writers: true, tags: false, threads: false } },
    );
    const seeAll = screen.getByRole("link", { name: "see all." });
    expect(seeAll.closest('[role="listbox"]')).toBeNull();
    expect(seeAll.getAttribute("tabindex")).toBeNull();
  });

  it("puts the threads before the tag row for a # search (flows#4)", () => {
    const { container } = renderGroups(
      {
        writers: [],
        tags: [{ tag: "harbour" }],
        threads: [{ thread: thread({ title: "Harbour lights" }), snippet: null, matchedStitchId: null }],
      },
      { query: "#harbour" },
    );
    const text = container.textContent ?? "";
    expect(text.indexOf("threads")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("threads")).toBeLessThan(text.indexOf("tags"));
  });

  it("orders flat row ids threads-first for a # search (flows#4)", () => {
    const results: SearchResults = {
      writers: [],
      tags: [{ tag: "harbour" }],
      threads: [{ thread: thread(), snippet: null, matchedStitchId: null }],
    };
    const ids = flatRowIds(results, "page", "test", "#harbour");
    expect(ids[0]).toContain("-thread-");
    expect(ids[1]).toContain("-tag-");
  });

  it("hides a blocked hand's heading and snippet like the reading view (code#18)", () => {
    const blocked = stitch({
      id: "sb",
      hand: "h-blocked",
      penName: "blockedwriter",
      text: "secret blocked opening words",
    });
    const result: SearchResults["threads"][number] = {
      thread: thread({ stitches: [blocked, stitch()] }),
      snippet: { text: blocked.text, ranges: [[0, 6]] },
      matchedStitchId: "sb",
    };
    renderGroups(
      { writers: [], tags: [], threads: [result] },
      { me: meWithBlockedHands([{ threadId: "t1", hand: "h-blocked" }]) },
    );
    const row = screen.getByRole("option");
    expect(row.textContent).not.toContain("secret blocked");
    expect(row.textContent).not.toContain("blockedwriter");
    expect(row.textContent).toContain("warm milk at midnight.");
  });
});

describe("search scope and count copy", () => {
  it("names the # and @ scopes as quiet lines", () => {
    expect(scopeLineFor("#harbour")).toBe("tags only.");
    expect(scopeLineFor("@moth")).toBe("writers only.");
    expect(scopeLineFor("harbour")).toBeNull();
  });

  it("counts results for screen readers without zero groups", () => {
    expect(resultCountText({ writers: [{ penName: "moth", handMark: null }], tags: [], threads: [] })).toBe("1 writer.");
    expect(resultCountText({ writers: [], tags: [], threads: [] })).toBe("no results.");
  });
});
