import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { feedCardForThread } from "@/domain/rules";
import type { ClientState, HandMark, Stitch, Thread } from "@/domain/types";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { Toaster } from "@/ui";
import { FeedCardView, threadFromCard } from "./feed-card-view";

/*
 * Plan 14c / D-51: a feed card draws its colophon marks by resolving
 * the slice's hand-mark ids through the client's public lookup,
 * exactly as the whole-thread page draws them from full stitches.
 * The people/share doubles mirror reading.test.tsx so this file
 * exercises only the card view's own wiring.
 */
vi.mock("@/features/people", async () => {
  const React = await import("react");
  return {
    PenNameLink: ({ penName, className }: { penName: string; className?: string }) =>
      React.createElement(
        "a",
        { href: `/w/${encodeURIComponent(penName)}`, className },
        penName,
      ),
    FollowButton: () => null,
  };
});

vi.mock("@/features/share", async () => {
  const React = await import("react");
  return {
    ShareButton: () =>
      React.createElement("button", { type: "button" }, "share"),
    ShareStitchButton: () =>
      React.createElement("button", { type: "button" }, "share this stitch"),
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

const NOW = "2026-12-11T12:00:00.000Z";

const HERON_MARK: HandMark = {
  id: "mark-heron",
  width: 200,
  height: 70,
  strokes: [
    [100, 5, 180, 5, 180, 40, 100, 40],
  ],
  createdAt: NOW,
};

function stitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "card-1",
    parentStitchId: null,
    hand: "hand-1",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "Some words from a stranger.",
    createdAt: NOW,
    ...partial,
  };
}

const knottedThread: Thread = {
  id: "card-1",
  form: "story",
  title: "Signed by heron",
  seed: null,
  tags: [],
  lang: "en",
  dailyLineId: null,
  dailyLineHead: null,
  createdAt: NOW,
  knottedAt: NOW,
  keptByMe: false,
  stitches: [
    stitch({
      id: "c1",
      signature: "named",
      penName: "heron",
      handMark: HERON_MARK,
      text: "Heron opens the thread here.",
    }),
    stitch({
      id: "c2",
      parentStitchId: "c1",
      hand: "hand-2",
      text: "A quiet anonymous reply.",
    }),
    stitch({
      id: "c3",
      parentStitchId: "c2",
      signature: "named",
      penName: "moth light",
      text: "Moth light signs without ink.",
    }),
  ],
  strands: [{ endStitchId: "c3", length: 3, knotted: true }],
};

const card = feedCardForThread(knottedThread, knottedThread.stitches);

function state(): ClientState {
  return {
    ready: true,
    me: null,
    threads: [knottedThread],
    notifications: [],
    seed: "",
    now: NOW,
    readLanguages: [],
  };
}

afterEach(() => {
  cleanup();
});

describe("threadFromCard (D-51 mark attachment)", () => {
  it("attaches the resolved mark by id to named slice stitches", () => {
    const thread = threadFromCard(
      card,
      null,
      new Map([[HERON_MARK.id, HERON_MARK]]),
    );
    expect(thread.stitches[0]?.handMark).toEqual(HERON_MARK);
    expect(thread.stitches[1]?.handMark ?? null).toBeNull();
    expect(thread.stitches[2]?.handMark ?? null).toBeNull();
  });

  it("leaves marks null without a lookup result (pre-D-51 fallback)", () => {
    const thread = threadFromCard(card, null);
    expect(thread.stitches[0]?.handMark ?? null).toBeNull();
  });

  it("never attaches a mark to an anonymous stitch, even with its id", () => {
    const forged = {
      ...card,
      visibleStitches: card.visibleStitches.map((entry) =>
        entry.id === "c2"
          ? { ...entry, handMarkId: HERON_MARK.id }
          : entry,
      ),
    };
    const thread = threadFromCard(
      forged,
      null,
      new Map([[HERON_MARK.id, HERON_MARK]]),
    );
    expect(thread.stitches[1]?.handMark ?? null).toBeNull();
  });
});

describe("FeedCardView (D-51 colophon marks)", () => {
  it("draws the resolved colophon mark, after lookup, as the thread page does", async () => {
    const client = makeFakeStitchedClient(state());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <FeedCardView card={card} />
        </Toaster>
      </StitchedProvider>,
    );
    const img = await screen.findByRole("img", { name: "heron's hand mark" });
    expect(img.getAttribute("class")).toContain("w-14");
    // The markless named hand stays a serif italic name, no image.
    expect(screen.queryByRole("img", { name: "moth light's hand mark" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByText("Signed by heron")).toBeTruthy(),
    );
  });

  it("renders name-only when the lookup resolves nothing", async () => {
    const client = makeFakeStitchedClient(state());
    client.fetchHandMarksByIds = async () => [];
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <FeedCardView card={card} />
        </Toaster>
      </StitchedProvider>,
    );
    await waitFor(() =>
      expect(screen.getByText("Signed by heron")).toBeTruthy(),
    );
    expect(screen.queryByRole("img", { name: "heron's hand mark" })).toBeNull();
  });
});

describe("FeedCardView card hierarchy (ui1)", () => {
  const AT = "2026-12-11T11:34:00.000Z";
  const uiThread: Thread = {
    id: "ui1-1",
    form: "lyric",
    title: "Night shift at the harbour",
    seed: "glove",
    tags: ["night shift", "harbour"],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: AT,
    knottedAt: null,
    keptByMe: false,
    stitches: [
      stitch({ id: "u1", threadId: "ui1-1", text: "The harbour lights hum low tonight.", createdAt: AT }),
      stitch({ id: "u2", threadId: "ui1-1", parentStitchId: "u1", hand: "hand-2", text: "A second hand answers quietly.", createdAt: AT }),
      stitch({ id: "u3", threadId: "ui1-1", parentStitchId: "u2", hand: "hand-3", text: "And a third joins the song.", createdAt: AT }),
    ],
    strands: [{ endStitchId: "u3", length: 3, knotted: false }],
  };

  function renderCard(thread: Thread) {
    const client = makeFakeStitchedClient(state());
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <FeedCardView card={feedCardForThread(thread, thread.stitches)} />
        </Toaster>
      </StitchedProvider>,
    );
  }

  it("reads title, body, one footer row, then the faint tags row", () => {
    renderCard(uiThread);

    expect(screen.getByRole("heading", { level: 2, name: "Night shift at the harbour" })).toBeTruthy();
    expect(screen.getByText("The harbour lights hum low tonight.")).toBeTruthy();

    /* The one footer row: form, hands, seed when used, time. */
    expect(screen.getByText("lyric")).toBeTruthy();
    expect(screen.getByText("3 hands")).toBeTruthy();
    expect(screen.getByText("seed: glove")).toBeTruthy();
    expect(screen.getByText("26m ago")).toBeTruthy();

    const whole = screen.getByRole("link", { name: "read the whole thread" });
    expect(whole.getAttribute("href")).toBe("/t/ui1-1");
    expect(screen.getByRole("link", { name: /add a stitch to Night shift/ })).toBeTruthy();

    const nightShift = screen.getByRole("link", { name: "search #night shift" });
    expect(nightShift.getAttribute("href")).toBe("/search?q=%23night%20shift");
    expect(screen.getByRole("link", { name: "search #harbour" })).toBeTruthy();
  });

  it("says nothing about strands on an unsplit card", () => {
    renderCard(uiThread);
    expect(screen.queryByText(/strands?\./)).toBeNull();
  });

  it("names the split once, in the read action: 'read 2 strands.' (Opus taste round)", () => {
    const splitThread: Thread = {
      ...uiThread,
      id: "ui1-split",
      stitches: [
        /* A long opening saturates the slice budget, so the slice shows
           the opening alone — the footer hands must still be the whole
           thread's (ST0 handCount), not the slice's one hand. */
        stitch({ id: "u1", threadId: "ui1-split", text: "The harbour lights hum low tonight over the water. ".repeat(6).trim(), createdAt: AT }),
        stitch({ id: "u2", threadId: "ui1-split", parentStitchId: "u1", hand: "hand-2", text: "A second hand answers quietly.", createdAt: AT }),
        stitch({ id: "u3", threadId: "ui1-split", parentStitchId: "u1", hand: "hand-3", text: "And a third joins the song.", createdAt: AT }),
        stitch({ id: "u4", threadId: "ui1-split", parentStitchId: "u3", hand: "hand-2", text: "The second hand returns on this strand.", createdAt: AT }),
      ],
      strands: [
        { endStitchId: "u2", length: 2, knotted: false },
        { endStitchId: "u4", length: 3, knotted: false },
      ],
    };
    renderCard(splitThread);
    /* Whole-thread hands over a first-strand slice name the slice (F18). */
    expect(screen.getByText("3 hands · first strand shown")).toBeTruthy();
    expect(screen.queryByText("1 hand")).toBeNull();
    /* The count lives only in the read action, never again in the meta line. */
    const footer = screen.getByText("lyric").closest("p");
    expect(footer?.textContent).toContain("lyric");
    expect(footer?.textContent).toContain("3 hands · first strand shown");
    expect(footer?.textContent).not.toContain("strands");
    const read = screen.getByRole("link", { name: "read 2 strands." });
    expect(read.getAttribute("href")).toBe("/t/ui1-split");
    expect(screen.getAllByText(/2 strands\./)).toHaveLength(1);
    // No strands mark rides the read link (ux apply): the card's
    // forking rail signals the split, "read 2 strands." names it.
    // btn-redo role 5 (meta): muted, unruled at rest, no glyph, no svg.
    expect(read.querySelector("[data-glyph]")).toBeNull();
    expect(read.querySelectorAll("svg")).toHaveLength(0);
    expect(read.className.split(" ")).toContain("text-ink-soft");
    expect(read.className.split(" ")).not.toContain("underline");
  });

  it("parts the card's rail into a neutral fork on a split card, and only there", () => {
    const forkThread: Thread = {
      ...uiThread,
      id: "ui1-fork",
      stitches: [
        stitch({ id: "f1", threadId: "ui1-fork", text: "The opening.", createdAt: AT }),
        stitch({ id: "f2", threadId: "ui1-fork", parentStitchId: "f1", hand: "hand-2", text: "One way ends here.", createdAt: AT }),
        stitch({ id: "f3", threadId: "ui1-fork", parentStitchId: "f1", hand: "hand-3", text: "Another way goes on.", createdAt: AT }),
        stitch({ id: "f4", threadId: "ui1-fork", parentStitchId: "f3", hand: "hand-4", text: "And ends further on.", createdAt: AT }),
      ],
      strands: [
        { endStitchId: "f2", length: 2, knotted: true },
        { endStitchId: "f4", length: 3, knotted: false },
      ],
    };
    const { container, unmount } = render(
      <StitchedProvider client={makeFakeStitchedClient(state())}>
        <Toaster>
          <FeedCardView card={feedCardForThread(forkThread, forkThread.stitches)} />
        </Toaster>
      </StitchedProvider>,
    );
    const fork = container.querySelector("[data-fork-rail]");
    expect(fork).not.toBeNull();
    const drawn = [...container.querySelectorAll("[data-fork-strand]")];
    // Neutral ink (founder): the feed fork is never dyed by hands.
    expect(drawn.every((g) => g.getAttribute("data-thread") === null)).toBe(true);
    expect(drawn.map((g) => g.getAttribute("data-fork-strand"))).toEqual(["f2", "f4"]);
    expect(container.querySelectorAll("[data-fork-bead]")).toHaveLength(1);
    unmount();

    const plain = render(
      <StitchedProvider client={makeFakeStitchedClient(state())}>
        <Toaster>
          <FeedCardView card={feedCardForThread(uiThread, uiThread.stitches)} />
        </Toaster>
      </StitchedProvider>,
    );
    expect(plain.container.querySelector("[data-fork-rail]")).toBeNull();
    expect(plain.container.querySelector("[data-fork-ending]")).toBeNull();
  });

  it("folds the cut count into the read action", () => {
    const client = makeFakeStitchedClient(state());
    const full = feedCardForThread(uiThread, uiThread.stitches);
    const cut = { ...full, visibleStitches: full.visibleStitches.slice(0, 1), stitchCount: 4 };
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <FeedCardView card={cut} />
        </Toaster>
      </StitchedProvider>,
    );

    const whole = screen.getByRole("link", { name: "read all 4 stitches." });
    expect(whole.getAttribute("href")).toBe("/t/ui1-1");
  });
});
