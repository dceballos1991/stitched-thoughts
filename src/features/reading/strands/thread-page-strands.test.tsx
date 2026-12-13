import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { Toaster } from "@/ui";
import { ThreadView } from "../thread-view";

/* The diagram is ST1's real <ThreadDiagram>: its ending buttons
   (data-ending) carry the pick. Navigation is controllable here:
   ?s= presets the strand, and replace() records and applies it. */
const nav = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replaced: [] as string[],
}));
vi.mock("next/navigation", async () => {
  const React = await import("react");
  const listeners = new Set<() => void>();
  return {
    useRouter: () => ({
      push: vi.fn(),
      replace: (url: string) => {
        nav.replaced.push(url);
        nav.params = new URLSearchParams(url.split("?")[1]?.split("#")[0] ?? "");
        // Like the real router, a replace re-renders readers of the
        // search params — sequential picks must land, not bail out.
        listeners.forEach((listener) => listener());
      },
      back: vi.fn(),
      refresh: vi.fn(),
      prefetch: vi.fn(),
    }),
    usePathname: () => window.location.pathname,
    useSearchParams: () =>
      React.useSyncExternalStore(
        (onStoreChange) => {
          listeners.add(onStoreChange);
          return () => {
            listeners.delete(onStoreChange);
          };
        },
        () => nav.params,
        () => nav.params,
      ),
    notFound: () => {
      throw new Error("notFound");
    },
  };
});

vi.mock("@/features/people", async () => {
  const React = await import("react");
  return {
    PenNameLink: ({ penName, className }: { penName: string; className?: string }) =>
      React.createElement("a", { href: `/w/${encodeURIComponent(penName)}`, className }, penName),
    FollowButton: () => React.createElement("button", { type: "button" }, "follow"),
  };
});
vi.mock("@/features/share", async () => {
  const React = await import("react");
  return {
    ShareButton: ({ thread, hideTrigger, open }: { thread: Thread; hideTrigger?: boolean; open?: boolean }) =>
      open
        ? React.createElement("div", { "data-share-open": thread.id }, "share sheet")
        : hideTrigger
          ? null
          : React.createElement("button", { type: "button", "aria-label": `share thread ${thread.id}` }, "share"),
    ShareStitchButton: () => React.createElement("button", { type: "button" }, "share this stitch"),
  };
});

const NOW = "2026-12-12T12:00:00.000Z";
function hoursAgo(hours: number): string {
  return new Date(Date.parse(NOW) - hours * 3_600_000).toISOString();
}

function makeStitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "loom-1",
    parentStitchId: null,
    hand: "hand-a",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "Some words from a stranger.",
    createdAt: hoursAgo(30),
    ...partial,
  };
}

function makeMe(partial: Partial<Me> = {}): Me {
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
    ...partial,
  };
}

/** The maximal shape: trunk of three, strand one runs to eight and
 * knotted, a second split inside the sibling subtree. Publish order
 * is array order; s11 (strand three's end) landed last. */
function maximalThread(partial: Partial<Thread> = {}): Thread {
  const stitches: Stitch[] = [
    makeStitch({ id: "s1", hand: "hand-a", text: "loom trunk one words here." }),
    makeStitch({ id: "s2", hand: "hand-b", parentStitchId: "s1", text: "loom trunk two words here." }),
    makeStitch({ id: "s3", hand: "hand-c", parentStitchId: "s2", text: "loom trunk three words here." }),
    makeStitch({ id: "s4", hand: "hand-d", parentStitchId: "s3", text: "strand one fourth stitch." }),
    makeStitch({ id: "s5", hand: "hand-e", parentStitchId: "s4", text: "strand one fifth stitch." }),
    makeStitch({ id: "s6", hand: "hand-a", parentStitchId: "s5", text: "strand one sixth stitch." }),
    makeStitch({ id: "s7", hand: "hand-b", parentStitchId: "s6", text: "strand one seventh stitch." }),
    makeStitch({ id: "s8", hand: "hand-c", parentStitchId: "s7", text: "In spring i wove the last row tied." }),
    makeStitch({ id: "s9", hand: "hand-d", parentStitchId: "s3", text: "strand two fourth stitch." }),
    makeStitch({ id: "s10", hand: "hand-e", parentStitchId: "s9", text: "Winter closed the shed door gently." }),
    makeStitch({ id: "s11", hand: "hand-f", parentStitchId: "s9", text: "By thaw the splices had taken strain." }),
  ];
  return {
    id: "loom-1",
    form: "story",
    title: "What the Loom Kept",
    seed: null,
    tags: ["loom"],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: hoursAgo(50),
    knottedAt: null,
    keptByMe: false,
    stitches,
    strands: [
      { endStitchId: "s8", length: 8, knotted: true },
      { endStitchId: "s10", length: 5, knotted: false },
      { endStitchId: "s11", length: 5, knotted: false },
    ],
    ...partial,
  };
}

function linearThread(): Thread {
  const stitches: Stitch[] = [
    makeStitch({ id: "l1", threadId: "lin-1", hand: "hand-a", text: "linear opening words here now." }),
    makeStitch({ id: "l2", threadId: "lin-1", hand: "hand-b", parentStitchId: "l1", text: "linear second stitch follows." }),
    makeStitch({ id: "l3", threadId: "lin-1", hand: "hand-c", parentStitchId: "l2", text: "linear third stitch closes." }),
  ];
  return {
    id: "lin-1",
    form: "story",
    title: "A linear thread",
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: hoursAgo(50),
    knottedAt: null,
    keptByMe: false,
    stitches,
    strands: deriveStrands({ stitches, knottedAt: null }),
  };
}

function makeState(thread: Thread, me: Me | null = makeMe()): ClientState {
  return {
    ready: true,
    me,
    threads: [thread],
    notifications: [],
    seed: "tide",
    now: NOW,
    readLanguages: [],
  };
}

function renderFull(thread: Thread, me: Me | null = makeMe()) {
  const client = makeFakeStitchedClient(makeState(thread, me));
  const baseKnot = client.knot.bind(client);
  const knot = vi.fn(async (...args: Parameters<typeof client.knot>) => baseKnot(...args));
  client.knot = knot;
  const baseAddStitch = client.addStitch.bind(client);
  const addStitch = vi.fn(async (...args: Parameters<typeof client.addStitch>) => baseAddStitch(...args));
  client.addStitch = addStitch;
  render(
    <StitchedProvider client={client}>
      <Toaster>
        <ThreadView thread={thread} variant="full" />
      </Toaster>
    </StitchedProvider>,
  );
  return { client, knot, addStitch };
}

function setParam(endId: string | null) {
  nav.params = endId === null ? new URLSearchParams() : new URLSearchParams(`s=${endId}`);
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
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // jsdom has no Web Animations API, which the drawer sheet animates with.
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
  // Reduced motion in every test here: the map shows finished at once
  // (no draw-on growth, no lit-path stagger) so picks land instantly.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
});

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.replaced.length = 0;
  window.history.pushState(null, "", "/t/loom-1");
});

afterEach(() => {
  cleanup();
});

describe("split thread page", () => {
  it("bare URL: full diagram over the default strand, meta names the split", () => {
    renderFull(maximalThread());
    expect(document.querySelector("[data-thread-diagram]")).toBeTruthy();
    // Arrives with the default strand selected (new ruling,
    // superseding R4's unpicked arrival): its ending is pressed and
    // its path lit on the map, matching the fork chooser below.
    expect(document.querySelector('[data-ending="s11"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector('[data-lit-path="s11"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: "skip to the writing." })).toBeTruthy();
    expect(screen.getByText("this thread splits here.")).toBeTruthy();
    expect(screen.getByText("pick an ending.")).toBeTruthy();
    expect(screen.getByText(/3 strands/)).toBeTruthy();
    // Default strand (s11's) reads below: its unique stitches only.
    expect(screen.getByText("By thaw the splices had taken strain.")).toBeTruthy();
    expect(screen.queryByText("strand one fourth stitch.")).toBeNull();
    expect(screen.queryByText("Winter closed the shed door gently.")).toBeNull();
    // Fork chooser stands in the column with the current strand lit.
    expect(screen.getByText("this thread splits here. choose a strand.")).toBeTruthy();
    const active = document.querySelector('[data-fork-tab="s11"]');
    expect(active?.getAttribute("data-selected")).toBe("true");
  });

  it("?s= names the strand: strip pinned, that strand's column only", () => {
    setParam("s10");
    renderFull(maximalThread());
    expect(document.querySelector("[data-thread-diagram-strip]")).toBeTruthy();
    expect(document.querySelector("[data-thread-diagram]")).toBeNull();
    expect(document.querySelector("[data-strand-strip]")).toBeTruthy();
    expect(screen.getByText("Winter closed the shed door gently.")).toBeTruthy();
    expect(screen.queryByText("By thaw the splices had taken strain.")).toBeNull();
    expect(screen.queryByText("strand one fourth stitch.")).toBeNull();
    expect(document.querySelector('[data-fork-tab="s10"]')?.getAttribute("data-selected")).toBe("true");
  });

  it("an unknown ?s= falls back to the default strand with the diagram open", () => {
    setParam("nope");
    renderFull(maximalThread());
    expect(document.querySelector("[data-thread-diagram]")).toBeTruthy();
    // No valid pick was named, so the default strand is selected.
    expect(document.querySelector('[data-ending="s11"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector('[data-lit-path="s11"]')).toBeTruthy();
  });

  it("skip to the writing folds the diagram without choosing a strand", async () => {
    const user = userEvent.setup();
    renderFull(maximalThread());
    await user.click(screen.getByRole("button", { name: "skip to the writing." }));
    expect(nav.replaced).toEqual([]);
    expect(document.querySelector("[data-thread-diagram]")).toBeNull();
    expect(document.querySelector("[data-thread-diagram-strip]")).toBeTruthy();
    // The default strand still reads in the column.
    expect(screen.getByText("By thaw the splices had taken strain.")).toBeTruthy();
  });

  it("picking an ending writes ?s= and the full map stays, redrawing the lit path to the chosen strand", async () => {
    const user = userEvent.setup();
    renderFull(maximalThread());
    await user.click(screen.getByRole("button", { name: /read the strand ending In spring/ }));
    expect(nav.replaced).toContain("/t/loom-1?s=s8");
    await waitFor(() => {
      expect(document.querySelector('[data-lit-path="s8"]')).toBeTruthy();
    });
    // No fold: the full-size map stands, the strip does not appear.
    expect(document.querySelector("[data-thread-diagram]")).toBeTruthy();
    expect(document.querySelector("[data-thread-diagram-strip]")).toBeNull();
    expect(document.querySelector("[data-strand-strip]")).toBeNull();
    expect(document.querySelector('[data-ending="s8"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("In spring i wove the last row tied.")).toBeTruthy();
    // Picking another ending redraws the lit path to that strand,
    // still without folding.
    await user.click(screen.getByRole("button", { name: /read the strand ending Winter closed/ }));
    expect(nav.replaced).toContain("/t/loom-1?s=s10");
    await waitFor(() => {
      expect(document.querySelector('[data-lit-path="s10"]')).toBeTruthy();
    });
    expect(document.querySelector("[data-thread-diagram-strip]")).toBeNull();
    expect(screen.getByText("Winter closed the shed door gently.")).toBeTruthy();
    expect(screen.queryByText("In spring i wove the last row tied.")).toBeNull();
  });

  it("clicking an unselected branch on the map switches the reading; clicking the lit branch does not re-pick", async () => {
    renderFull(maximalThread());
    fireEvent.click(document.querySelector('[data-branch-hit="s10"]') as Element);
    expect(nav.replaced).toContain("/t/loom-1?s=s10");
    await waitFor(() => {
      expect(document.querySelector('[data-lit-path="s10"]')).toBeTruthy();
    });
    expect(document.querySelector("[data-thread-diagram]")).toBeTruthy();
    expect(document.querySelector("[data-thread-diagram-strip]")).toBeNull();
    expect(screen.getByText("Winter closed the shed door gently.")).toBeTruthy();
    const replacedCount = nav.replaced.length;
    fireEvent.click(document.querySelector('[data-branch-hit="s10"]') as Element);
    expect(nav.replaced).toHaveLength(replacedCount);
    // Keyboard on another branch switches too.
    fireEvent.keyDown(document.querySelector('[data-branch-hit="s8"]') as Element, { key: "Enter" });
    expect(nav.replaced).toContain("/t/loom-1?s=s8");
    await waitFor(() => {
      expect(document.querySelector('[data-lit-path="s8"]')).toBeTruthy();
    });
  });

  it("the fork chooser re-flows the column and follows with the URL", async () => {
    const user = userEvent.setup();
    setParam("s11");
    renderFull(maximalThread());
    await user.click(screen.getByRole("button", { name: /strand ending In spring/ }));
    expect(nav.replaced).toContain("/t/loom-1?s=s8");
    await waitFor(() => {
      expect(screen.queryByText("In spring i wove the last row tied.")).toBeTruthy();
    });
    expect(screen.queryByText("By thaw the splices had taken strain.")).toBeNull();
    expect(document.querySelector('[data-fork-tab="s8"]')?.getAttribute("data-selected")).toBe("true");
    // The diagram stayed folded (strip) over the chosen strand.
    expect(document.querySelector("[data-thread-diagram-strip]")).toBeTruthy();
  });

  it("a knotted strand reads knotted under its column while siblings stay open", () => {
    setParam("s8");
    renderFull(maximalThread());
    expect(screen.getByText("this strand is knotted.")).toBeTruthy();
    expect(document.querySelector('[data-seam-ending="knotted"]')).toBeTruthy();
  });

  it("the note counts stitches along the strand, not the whole thread", async () => {
    const user = userEvent.setup();
    setParam("s10");
    renderFull(maximalThread());
    await user.click(screen.getByRole("button", { name: /stitch 5 of 5 by anonymous/ }));
    const note = await waitFor(() => {
      const el = document.querySelector("[data-stitch-note]");
      if (el === null) throw new Error("note not open");
      return el;
    });
    expect(note.textContent).toContain("stitch 5 of 5");
    expect(note.textContent).toContain("6 words");
    expect(note.textContent).not.toContain("of 11");
  });

  it("the new-since rule sits only on the strand that moved", () => {
    const me = makeMe({ lastReadStitchIds: { "loom-1": "s9" } });
    setParam("s8");
    const first = renderFull(maximalThread(), me);
    expect(document.querySelector("[data-new-since-rule]")).toBeNull();
    cleanup();
    void first;
    setParam("s10");
    renderFull(maximalThread(), me);
    expect(document.querySelector("[data-new-since-rule]")).toBeTruthy();
  });
});

describe("start a strand from here", () => {
  it("the door shows on a stitch with one continuation and arms the composer line", async () => {
    const user = userEvent.setup();
    window.history.pushState(null, "", "/t/lin-1");
    renderFull(linearThread());
    await user.click(screen.getByRole("button", { name: /stitch 1 of 3 by anonymous/ }));
    const door = await screen.findByRole("button", { name: "start a strand from here." });
    await user.click(door);
    expect(await screen.findByText("starting a strand from this stitch.")).toBeTruthy();
  });

  it("publishing while armed splits from that stitch, then releases the target", async () => {
    const user = userEvent.setup();
    window.history.pushState(null, "", "/t/lin-1");
    const { addStitch } = renderFull(linearThread());
    await user.click(screen.getByRole("button", { name: /stitch 1 of 3 by anonymous/ }));
    await user.click(await screen.findByRole("button", { name: "start a strand from here." }));
    expect(await screen.findByText("starting a strand from this stitch.")).toBeTruthy();
    await user.type(screen.getByRole("textbox", { name: "add a stitch" }), "and here the road divides quietly.");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    await waitFor(() => expect(addStitch).toHaveBeenCalled());
    expect(addStitch).toHaveBeenCalledWith(
      expect.objectContaining({ afterStitchId: "l1", startStrand: true }),
    );
    await waitFor(() => {
      expect(screen.queryByText("starting a strand from this stitch.")).toBeNull();
    });
  });

  it("no door at the strand limit, on my own stitch, or signed out", async () => {
    const user = userEvent.setup();
    renderFull(maximalThread());
    // s1 has exactly one continuation: only the strand limit hides the door.
    await user.click(screen.getByRole("button", { name: /stitch 1 of 5 by anonymous/ }));
    await screen.findByText(/stitch 1 of 5/);
    expect(screen.queryByRole("button", { name: "start a strand from here." })).toBeNull();
    cleanup();

    const mine = maximalThread({
      stitches: maximalThread().stitches.map((stitch) =>
        stitch.id === "s1" ? { ...stitch, isMine: true, signature: "named" as const, penName: "wren" } : stitch,
      ),
    });
    renderFull(mine);
    await user.click(screen.getByRole("button", { name: /stitch 1 of 5 by you/ }));
    await screen.findByText(/stitch 1 of 5/);
    expect(screen.queryByRole("button", { name: "start a strand from here." })).toBeNull();
    cleanup();

    renderFull(linearThread(), null);
    await user.click(screen.getByRole("button", { name: /stitch 1 of 3 by anonymous/ }));
    await screen.findByText(/stitch 1 of 3/);
    expect(screen.queryByRole("button", { name: "start a strand from here." })).toBeNull();
  });
});

describe("knotting one strand", () => {
  it("the opener knots the strand being read, with strand copy and no colophon preview", async () => {
    const user = userEvent.setup();
    const opened = maximalThread({
      stitches: maximalThread().stitches.map((stitch) =>
        stitch.id === "s1" ? { ...stitch, isMine: true, signature: "named" as const, penName: "wren" } : stitch,
      ),
    });
    setParam("s10");
    const { knot } = renderFull(opened);
    expect(screen.getByText("you opened this thread. knot this strand when it feels complete.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "knot it" }));
    expect(await screen.findByText("knot this strand?")).toBeTruthy();
    expect(screen.getByText("this strand will be complete. the others stay open.")).toBeTruthy();
    expect(document.querySelector("[data-colophon-preview]")).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "knot it" }).at(-1) as HTMLElement);
    await waitFor(() => expect(knot).toHaveBeenCalled());
    expect(knot).toHaveBeenCalledWith("loom-1", "s10");
  });
});

describe("unsplit thread", () => {
  it("draws no diagram, no chooser and no strand meta — exactly as before", () => {
    window.history.pushState(null, "", "/t/lin-1");
    renderFull(linearThread());
    expect(document.querySelector("[data-thread-diagram]")).toBeNull();
    expect(document.querySelector("[data-thread-diagram-strip]")).toBeNull();
    expect(document.querySelector("[data-fork-chooser]")).toBeNull();
    expect(screen.queryByText(/strands/)).toBeNull();
    expect(screen.getByText("linear third stitch closes.")).toBeTruthy();
    expect(document.querySelector('[data-seam-ending="open"]')).toBeTruthy();
  });
});

describe("strand fade on open (perf-nav P3)", () => {
  it("stands lit on first mount, and only cross-fades on a strand switch", async () => {
    window.history.pushState(null, "", "/t/loom-1");
    setParam(null);
    renderFull(maximalThread());
    const fade = () => document.querySelector("[data-strand-fade]");
    expect(fade()?.className).toContain("opacity-100");
    expect(fade()?.className).not.toContain("opacity-0");

    const ending = document.querySelector('[data-ending="s10"]');
    if (ending === null) throw new Error("missing ending button");
    fireEvent.click(ending);

    /* The switch itself replays the cross-fade: the new path starts
       settled out, then the next frame lights it. */
    expect(fade()?.className).toContain("opacity-0");
    await waitFor(() => {
      expect(fade()?.className).toContain("opacity-100");
      expect(fade()?.className).not.toContain("opacity-0");
    });
    expect(screen.getByText("Winter closed the shed door gently.")).toBeTruthy();
  });
});
