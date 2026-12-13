import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState, Me, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { Toaster } from "@/ui";
import { ThreadView } from "./thread-view";

const NOW = "2026-12-11T12:00:00.000Z";

function makeThread(partial: Partial<Thread> = {}): Thread {
  const stitches: Thread["stitches"] = [
    {
      id: "s1",
      threadId: "open-1",
      parentStitchId: null,
      hand: "hand-1",
      signature: "anonymous",
      penName: null,
      isMine: false,
      text: "The tide was turning before any of us arrived.",
      createdAt: NOW,
    },
  ];
  return {
    id: "open-1",
    form: "story",
    title: "The tide was turning",
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: NOW,
    knottedAt: null,
    keptByMe: false,
    stitches,
    strands: deriveStrands({ stitches, knottedAt: null }),
    ...partial,
  };
}

function makeMe(partial: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "wren",
    claimed: true,
    spoolByUnit: { word: 10, char: 0 },
    keptDates: [],
    wordsUsedToday: 10,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...partial,
  };
}

function makeState(partial: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe(),
    threads: [makeThread()],
    notifications: [],
    seed: "tide",
    now: NOW,
    readLanguages: [],
    ...partial,
  };
}

function renderWith(state: ClientState, ui: ReactNode) {
  const client = makeFakeStitchedClient(state);
  render(
    <StitchedProvider client={client}>
      <Toaster>{ui}</Toaster>
    </StitchedProvider>,
  );
  return client;
}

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

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
});

describe("the keep ribbon (keep-k1 GROW)", () => {
  it("hangs an outlined ribbon at the card's top right, named and pressed-state true to the thread", () => {
    renderWith(makeState(), <ThreadView thread={makeThread()} variant="card" />);
    const ribbon = screen.getByRole("button", { name: "keep The tide was turning" });
    expect(ribbon.getAttribute("aria-pressed")).toBe("false");
    expect(ribbon.getAttribute("title")).toBe("keep The tide was turning");
    expect(ribbon.className).toContain("absolute");
    /* Above the card body: the stitch text must not swallow its clicks. */
    expect(ribbon.className).toContain("z-10");
    expect(ribbon.className).toContain("top-0");
    expect(ribbon.className).toContain("right-3");
    /* Fixed 44x44 box in both states: only the clipped fill layers
       inside it change, so a keep press can never shift the layout
       around the ribbon. The ribbon itself may overflow the box
       (overflow visible) without touching any layout box. */
    expect(ribbon.className).toContain("h-11");
    expect(ribbon.className).toContain("w-11");
    expect(ribbon.className).toContain("overflow-visible");
    expect(ribbon.className).toContain("hover:bg-transparent");
    expect(ribbon.className).toContain("active:bg-transparent");
    expect(ribbon.className).not.toContain("opacity-");
    /* The overflow layer never takes the clicks its tail covers. */
    const wrap = ribbon.querySelector("[data-keep-ribbon]");
    expect(wrap?.className).toContain("pointer-events-none");
    expect(wrap?.className).toContain("overflow-visible");
    /* Unkept: the short outline tab shows; the long ink fill sits
       clipped shut above it, ready to grow. */
    const outline = ribbon.querySelector<SVGSVGElement>("[data-keep-outline]");
    expect(outline?.className.baseVal ?? "").toContain("fill-paper-raised");
    expect(outline?.className.baseVal ?? "").toContain("text-rule-strong");
    expect(outline?.className.baseVal ?? "").toContain("h-7");
    const fill = ribbon.querySelector<SVGSVGElement>("[data-keep-fill]");
    expect(fill?.getAttribute("data-kept")).toBe("false");
    expect(fill?.className.baseVal ?? "").toContain("keep-ribbon-fill");
    expect(fill?.className.baseVal ?? "").toContain("fill-ink");
    expect(fill?.className.baseVal ?? "").toContain("h-12");
    /* The ribbon is the only keep control: the footer placement is gone. */
    expect(screen.getAllByRole("button", { name: /^(keep|kept)/ })).toHaveLength(1);
  });

  it("grows the long ink fill over the outline when kept, through the same toggle call", async () => {
    const user = userEvent.setup();
    const client = renderWith(makeState(), <ThreadView thread={makeThread()} variant="card" />);
    const toggleKeep = vi.spyOn(client, "toggleKeep");
    const ribbon = screen.getByRole("button", { name: "keep The tide was turning" });
    await user.click(ribbon);
    await waitFor(() => expect(ribbon.getAttribute("aria-pressed")).toBe("true"));
    expect(toggleKeep).toHaveBeenCalledWith("open-1");
    const kept = screen.getByRole("button", { name: "kept" });
    expect(kept.getAttribute("title")).toBe("kept");
    /* The fill layer opens (data-kept drives the clip-path reveal in
       globals.css); the button box is still the same 44x44. */
    const fill = kept.querySelector<SVGSVGElement>("[data-keep-fill]");
    expect(fill?.getAttribute("data-kept")).toBe("true");
    expect(fill?.className.baseVal ?? "").toContain("fill-ink");
    expect(fill?.className.baseVal ?? "").toContain("h-12");
    expect(kept.className).toContain("h-11");
    expect(kept.className).toContain("w-11");
    /* The short outline tab stays beneath the fill (it is what the
       un-keep hands back to); no pop animation remains. */
    expect(kept.querySelector("[data-keep-outline]")).toBeTruthy();
    expect(kept.querySelector(".keep-ribbon-pop")).toBeNull();
  });

  it("shrinks back to the short outline when un-kept, with no pop", async () => {
    const user = userEvent.setup();
    renderWith(
      makeState({ me: makeMe({ keeps: ["open-1"] }) }),
      <ThreadView thread={makeThread()} variant="card" />,
    );
    const kept = screen.getByRole("button", { name: "kept" });
    await user.click(kept);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "keep The tide was turning" }).getAttribute("aria-pressed")).toBe(
        "false",
      ),
    );
    const unkept = screen.getByRole("button", { name: "keep The tide was turning" });
    expect(unkept.querySelector("[data-keep-fill]")?.getAttribute("data-kept")).toBe("false");
    expect(unkept.querySelector("[data-keep-outline]")).toBeTruthy();
    expect(unkept.querySelector(".keep-ribbon-pop")).toBeNull();
  });

  it("reads kept from the first render on a kept thread", () => {
    renderWith(
      makeState({ me: makeMe({ keeps: ["open-1"] }) }),
      <ThreadView thread={makeThread()} variant="card" />,
    );
    const ribbon = screen.getByRole("button", { name: "kept" });
    expect(ribbon.getAttribute("aria-pressed")).toBe("true");
    expect(ribbon.querySelector("svg")?.className.baseVal ?? "").toContain("fill-ink");
    /* Settled from the first render: the fill opens without needing
       a press (no transition runs on mount). */
    expect(ribbon.querySelector("[data-keep-fill]")?.getAttribute("data-kept")).toBe("true");
  });

  it("hangs at the first line when the card is untitled", () => {
    renderWith(makeState(), <ThreadView thread={makeThread({ title: null })} variant="card" />);
    const ribbons = screen.getAllByRole("button", { name: /^keep / });
    expect(ribbons).toHaveLength(1);
    expect(ribbons[0]?.className).toContain("absolute");
  });

  it("holds the first stitch's first lines clear on an untitled card, in both ribbon states", () => {
    renderWith(makeState(), <ThreadView thread={makeThread({ title: null })} variant="card" />);
    const spacer = document.querySelector("[data-stitch-text] [data-ribbon-spacer]");
    expect(spacer).not.toBeNull();
    expect(spacer?.className).toContain("float-right");
    expect(spacer?.className).toContain("h-12");
    cleanup();
    /* Kept hangs lower (h-12) — the same spacer already covers it. */
    renderWith(
      makeState({ me: makeMe({ keeps: ["open-1"] }) }),
      <ThreadView thread={makeThread({ title: null })} variant="card" />,
    );
    expect(document.querySelectorAll("[data-ribbon-spacer]")).toHaveLength(1);
    expect(document.querySelector("[data-stitch-text] [data-ribbon-spacer]")).not.toBeNull();
  });

  it("holds the daily-line head clear when it stands first on an untitled card", () => {
    renderWith(
      makeState(),
      <ThreadView
        thread={makeThread({ title: null, dailyLineId: "en-001", dailyLineHead: "tank nine held the light" })}
        variant="card"
      />,
    );
    expect(document.querySelector("[data-daily-line-head] [data-ribbon-spacer]")).not.toBeNull();
    expect(document.querySelector("[data-stitch-text] [data-ribbon-spacer]")).toBeNull();
  });

  it("holds the first stitch clear under a title in both ribbon states, so keep never reflows it", () => {
    /* The reservation is sign-in-only (ribbonReservation): the
       spacer stands unkept and kept alike, so pressing keep can
       never add it and shift the lines around the ribbon. */
    renderWith(makeState(), <ThreadView thread={makeThread()} variant="card" />);
    expect(document.querySelector("[data-stitch-text] [data-ribbon-spacer]")).not.toBeNull();
    cleanup();
    renderWith(
      makeState({ me: makeMe({ keeps: ["open-1"] }) }),
      <ThreadView thread={makeThread()} variant="card" />,
    );
    expect(document.querySelector("[data-stitch-text] [data-ribbon-spacer]")).not.toBeNull();
  });

  it("holds the daily-line head clear under a title too, in both ribbon states", () => {
    renderWith(
      makeState(),
      <ThreadView
        thread={makeThread({ dailyLineId: "en-001", dailyLineHead: "tank nine held the light" })}
        variant="card"
      />,
    );
    expect(document.querySelector("[data-daily-line-head] [data-ribbon-spacer]")).not.toBeNull();
    expect(document.querySelector("[data-stitch-text] [data-ribbon-spacer]")).toBeNull();
  });

  it("reserves nothing signed out, when there is no ribbon", () => {
    renderWith(
      makeState({ me: null }),
      <ThreadView thread={makeThread({ title: null })} variant="card" />,
    );
    expect(document.querySelector("[data-ribbon-spacer]")).toBeNull();
  });

  it("stands in the full thread header, and nowhere else", () => {
    renderWith(makeState(), <ThreadView thread={makeThread()} variant="full" />);
    const ribbon = screen.getByRole("button", { name: "keep The tide was turning" });
    /* In the header's first row, in flow beside the title. */
    expect(ribbon.className).toContain("relative");
    expect(ribbon.className).not.toContain("absolute");
    /* The same fixed 44x44 box as on cards. */
    expect(ribbon.className).toContain("h-11");
    expect(ribbon.className).toContain("w-11");
    /* One ribbon only: the action row's old word toggle is gone. */
    expect(screen.getAllByRole("button", { name: /^(keep|kept)/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^keep$/ })).toBeNull();
  });

  it("hides signed out on both surfaces", () => {
    renderWith(makeState({ me: null }), <ThreadView thread={makeThread()} variant="card" />);
    expect(screen.queryByRole("button", { name: /^(keep|kept)/ })).toBeNull();
    cleanup();
    renderWith(makeState({ me: null }), <ThreadView thread={makeThread()} variant="full" />);
    expect(screen.queryByRole("button", { name: /^(keep|kept)/ })).toBeNull();
  });
});
