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
    expect(img.getAttribute("class")).toContain("w-18");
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
