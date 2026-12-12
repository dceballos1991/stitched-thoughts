import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { StitchedClient } from "@/data/client";
import type { HandMark, Me, SearchResults, SearchThreadResult } from "@/domain/types";
import {
  HighlightedText,
  ResultsGroups,
  SearchStartPoints,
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

const handMark: HandMark = {
  id: "hm-1",
  width: 10,
  height: 10,
  strokes: [
    [0, 0, 10, 0, 10, 10, 0, 10, 0, 0],
  ],
  createdAt: "2026-12-01T00:00:00Z",
};

/**
 * A minimal v2 search projection (D-36). The fixture keeps the old
 * heading/byline/threadId override vocabulary and maps it onto the
 * card + matched stitch id, so call sites read as before.
 */
function searchThread(
  overrides: Partial<SearchThreadResult> & {
    heading?: string;
    byline?: string | null;
    threadId?: string;
  } = {},
): SearchThreadResult {
  const { heading, byline, threadId, card, ...rest } = overrides;
  const title = heading ?? "warm milk at midnight.";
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

function fakeClient(me: Me | null = null): StitchedClient {
  // Plan 14b step 2: the shared fake harness over an empty snapshot;
  // these tests render rows from props, the client only backstops.
  return makeFakeStitchedClient({
    ready: true,
    me,
    threads: [],
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
    readLanguages: [],
  });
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
    claimed: true,
    spoolByUnit: { word: 0, char: 0 },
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
      threads: [searchThread({ heading: "Harbour lights" })],
    });
    const text = container.textContent ?? "";
    const writersAt = text.indexOf("writers");
    const tagsAt = text.indexOf("tags");
    const threadsAt = text.indexOf("threads");
    expect(writersAt).toBeGreaterThanOrEqual(0);
    expect(tagsAt).toBeGreaterThan(writersAt);
    expect(threadsAt).toBeGreaterThan(tagsAt);
  });

  it("renders only the minimal projection: heading, snippet, byline (F3)", () => {
    const result = searchThread({
      heading: "Harbour lights",
      snippet: { text: "the harbour light held steady.", ranges: [[4, 11]] },
      byline: "moth",
    });
    // The v2 projection carries the card, the snippet window and the
    // one named matched stitch id — no rank, thread counts or hands.
    expect(Object.keys(result).sort()).toEqual(["card", "matchedStitchId", "snippet"]);
    renderGroups({ writers: [], tags: [], threads: [result] });
    const row = screen.getByRole("option");
    expect(row.textContent).toContain("Harbour lights");
    expect(row.textContent).toContain("— moth");
    expect(row.querySelector("mark")?.textContent).toBe("harbour");
    expect(row.getAttribute("href")).toBe("/t/t1");
  });

  it("shows no byline when the matched stitch is anonymous (byline null)", () => {
    const result = searchThread({
      snippet: { text: "the harbour light held steady.", ranges: [[4, 11]] },
      byline: null,
    });
    renderGroups({ writers: [], tags: [], threads: [result] });
    const row = screen.getByRole("option");
    expect(row.textContent).toContain("harbour");
    expect(row.textContent).not.toContain("moth");
    expect(row.textContent).not.toContain("—");
    expect(row.querySelector("mark")?.textContent).toBe("harbour");
  });

  it("shows the pen name only when the projection carries a byline", () => {
    const result = searchThread({
      snippet: { text: "warm milk at midnight.", ranges: [[0, 4]] },
      byline: "moth",
    });
    renderGroups({ writers: [], tags: [], threads: [result] });
    expect(screen.getByRole("option").textContent).toContain("— moth");
  });

  it("shows no byline when only a title matched (snippet and byline null)", () => {
    const result = searchThread({ heading: "Harbour lights" });
    renderGroups({ writers: [], tags: [], threads: [result] });
    const row = screen.getByRole("option");
    expect(row.textContent).toContain("Harbour lights");
    expect(row.textContent).not.toContain("moth");
    expect(row.textContent).not.toContain("—");
  });

  it("names the matched tag on a tag-only row, and sets the heading larger than the snippet (F-26)", () => {
    const result = searchThread({ heading: "Harbour lights" });
    renderGroups({ writers: [], tags: [], threads: [result] }, { query: "#harbour" });
    const row = screen.getByRole("option");
    expect(row.textContent).toContain("#harbour");
    expect(row.querySelector(".text-title")).toBeTruthy();

    cleanup();
    renderGroups({ writers: [], tags: [], threads: [result] }, { query: "harbour" });
    expect(screen.getByRole("option").textContent).not.toContain("#harbour");
  });

  it("gives the start-point buttons 44px touch targets (F-12)", () => {
    render(<SearchStartPoints seed="glove" tags={["night shift"]} onPick={() => {}} />);
    for (const button of screen.getAllByRole("button")) {
      expect(button.className).toContain("min-h-11");
      expect(button.className).toContain("inline-flex");
    }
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
      threads: [searchThread({ heading: "Harbour lights" })],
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
        threads: [searchThread({ heading: "Harbour lights" })],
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
      threads: [searchThread()],
    };
    const ids = flatRowIds(results, "page", "test", "#harbour");
    expect(ids[0]).toContain("-thread-");
    expect(ids[1]).toContain("-tag-");
  });

  it("renders only the reader-filtered projection a blocked hand produces (F8)", () => {
    // Blocks are applied client/server-side before projection (F8):
    // for a reader who blocked the opening hand, the row that arrives
    // carries the first visible words as its heading and no snippet
    // or byline from the blocked stitch. The row renders exactly
    // that — blocked words and names never reach the UI at all.
    const result = searchThread({ heading: "warm milk at midnight." });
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
