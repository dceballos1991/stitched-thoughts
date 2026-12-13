import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState, Me, PublicStats, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { Toaster } from "@/ui";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { ProfilePage } from "./profile";

const notFoundCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("next/navigation", () => ({
  // Records instead of throwing: the paged hook answers async, so the
  // boundary throw lands in a passive effect after the assertion
  // point and surfaces as an unhandled error. The title + this call
  // are the observable contract here.
  notFound: () => {
    notFoundCalls.count += 1;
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
    parentStitchId: null,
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
  const base: Thread = {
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
    strands: [],
    ...partial,
  };
  const stitches = base.stitches.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: base.stitches[index - 1]?.id ?? null },
  );
  return {
    ...base,
    stitches,
    strands: partial.strands ?? deriveStrands({ stitches, knottedAt: base.knottedAt }),
  };
}

function makeClient(initial: ClientState, publicStats?: Record<string, PublicStats>) {
  // Plan 14b step 2: the shared fake harness (was a hand-rolled
  // client literal). Per-profile public stats stay a test override:
  // the paged profile carries none in the fake, so the page fetches.
  const client = makeFakeStitchedClient(initial);
  const baseToggleFollow = client.toggleFollow;
  const toggleFollow = vi.fn(async (penName: string) => {
    await baseToggleFollow(penName);
  });
  client.toggleFollow = toggleFollow;
  client.getPublicStats = vi.fn(
    async (penName: string) => publicStats?.[penName] ?? null,
  );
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

    const heading = await screen.findByRole("heading", { name: "moth" });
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

  it("rests the writer's note under the pen name, in the reading serif", async () => {
    const thread = makeThread("t1", { title: "Named thread" });
    const { client } = makeClient(makeState({ threads: [thread] }));
    const baseFetch = client.fetchProfilePage;
    client.fetchProfilePage = async (penName, cursor) => {
      const page = await baseFetch(penName, cursor);
      if (page.profile === null) return page;
      return {
        ...page,
        profile: { ...page.profile, profileNote: "night pieces, tenderly.\nbuses and crossings." },
      };
    };
    renderPage(client, "moth");
    const note = await screen.findByText(/night pieces, tenderly\./);
    expect(note.className).toContain("font-serif");
    expect(note.className).toContain("whitespace-pre-line");
  });

  it("shows no placeholder when the writer keeps no note", async () => {
    const thread = makeThread("t1", { title: "Named thread" });
    const { client } = makeClient(makeState({ threads: [thread] }));
    renderPage(client, "moth");
    await screen.findByRole("heading", { name: "moth" });
    await screen.findByText("Named thread");
    expect(screen.queryByText(/a note for your readers/)).toBeNull();
  });

  it("never shows anonymous-only work, and shows no counts at all", async () => {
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
    expect(await screen.findByRole("heading", { name: "Named thread" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Anonymous only thread" })).toBeNull();
    expect(screen.queryByText(/This anonymous stitch stays off the profile/)).toBeNull();
  });

  it("shows following state for a followed writer", async () => {
    const { client } = makeClient(
      makeState({
        me: makeMe({ following: ["moth"] }),
        threads: [makeThread("t1")],
      }),
    );
    renderPage(client, "moth");
    expect(await screen.findByRole("button", { name: "following" })).toBeTruthy();
  });

  it("names your named work when it is you, and links to your page", async () => {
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

    expect(await screen.findByText(/this is your named work/)).toBeTruthy();
    const yourPage = screen.getByRole("link", { name: "your page" });
    expect(yourPage.getAttribute("href")).toBe("/me");
    expect(screen.queryByRole("button", { name: /follow/i })).toBeNull();
  });

  it("is quiet when it is me with no named stitches yet", async () => {
    const { client } = makeClient(makeState({ me: makeMe({ penName: "moth" }), threads: [] }));
    renderPage(client, "moth");

    expect(await screen.findByRole("heading", { name: "moth" })).toBeTruthy();
    expect(screen.queryByText(/0 named stitches · 0 threads/)).toBeNull();
    expect(screen.getByText(/this is your named work/)).toBeTruthy();
    /* UXME-21: no mark yet invites one, anchored on /me. */
    expect(screen.getByRole("link", { name: "make your hand mark" }).getAttribute("href")).toBe("/me");
    expect(screen.getByText("no named stitches yet.")).toBeTruthy();
  });

  it("shows the profile signed out, without a follow button", async () => {
    const { client } = makeClient(makeState({ me: null, threads: [makeThread("t1")] }));
    renderPage(client, "moth");

    expect(await screen.findByRole("heading", { name: "moth" })).toBeTruthy();
    expect(screen.queryByText(/1 named stitch · 1 thread/)).toBeNull();
    expect(screen.queryByRole("button", { name: /follow/i })).toBeNull();
  });

  it("404s once ready when the pen name has no named stitches, titled for the writer not-found", async () => {
    const { client } = makeClient(makeState({ threads: [makeThread("t1")] }));
    renderPage(client, "ghost");
    // The paged profile answers null async; ready + null profile is the
    // definitive not-found (D-14), titled before the boundary throws.
    await waitFor(() => {
      expect(document.title).toBe("this pen name isn't here · stitched thoughts");
    });
    expect(notFoundCalls.count).toBeGreaterThan(0);
  });

  it("renders nothing before ready instead of 404ing", () => {
    const { client } = makeClient(makeState({ ready: false, threads: [] }));
    const { container } = renderPage(client, "moth");
    expect(container.textContent).toBe("");
  });

  it("appears when the client becomes ready after first rendering nothing", async () => {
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
    expect(await screen.findByRole("heading", { name: "moth" })).toBeTruthy();
  });

  it("shows the large hand mark specimen under the pen name when the writer has one", async () => {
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
    const img = await screen.findByRole("img", { name: "moth's hand mark" });
    expect(img.getAttribute("class")).toContain("w-32");
  });

  it("shows no specimen when the writer has no hand mark", async () => {
    const { client } = makeClient(makeState({ threads: [makeThread("t1")] }));
    renderPage(client, "moth");
    expect(screen.queryByRole("img", { name: "moth's hand mark" })).toBeNull();
  });

  it("shows the quiet snapshot line under the pen name, dated by its title", async () => {
    const { client } = makeClient(makeState({ threads: [makeThread("t1")] }), {
      moth: { threadsStitched: 14, keptCount: 31, asOf: "2026-12-11" },
    });
    renderPage(client, "moth");
    const heading = await screen.findByRole("heading", { name: "moth" });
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

  it("stands in the writer shell while the profile page is pending (perf-nav P4)", () => {
    const { client } = makeClient(makeState({ threads: [makeThread("t1")] }));
    client.fetchProfilePage = () => new Promise(() => {});
    renderPage(client, "moth");
    expect(document.querySelector('[data-shell="writer"]')).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "moth" })).toBeNull();
  });
});
