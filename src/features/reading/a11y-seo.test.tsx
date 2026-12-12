import { deriveStrands } from "@/domain/rules";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { feedCardForThread } from "@/domain/rules";
import type { ClientState, Stitch, Thread } from "@/domain/types";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { Toaster } from "@/ui";
import { FeedCardView } from "./feed-card-view";
import { threadLangAttrs } from "./format";
import { ThreadView } from "./thread-view";

/*
 * seo-c accessibility fixes (quality Q5/Q10): per-thread lang/dir on
 * the article, a visually-hidden h2 on untitled cards, and 44px
 * coarse-pointer targets in the meta line. The people/share/compose
 * doubles mirror reading.test.tsx so only the reading surfaces'
 * own markup is under test.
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

vi.mock("@/features/compose", async () => {
  const React = await import("react");
  return {
    StitchComposer: () => React.createElement("div", null, "composer"),
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const NOW = "2026-12-11T12:00:00.000Z";

function stitch(partial: Partial<Stitch> & { id: string }): Stitch {
  return {
    threadId: "t-a11y",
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

function thread(partial: Partial<Thread>): Thread {
  const base: Omit<Thread, "strands"> = {
    id: "t-a11y",
    form: "story",
    title: null,
    seed: null,
    tags: ["noche"],
    lang: "es",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: NOW,
    knottedAt: null,
    keptByMe: false,
    stitches: [
      stitch({ id: "s1", text: "desde la puerta solo miraba el río" }),
      stitch({ id: "s2", hand: "hand-2", parentStitchId: "s1", text: "y el río seguía bajando" }),
    ],
    ...partial,
  };
  return {
    ...base,
    strands: partial.strands ?? deriveStrands({ stitches: base.stitches, knottedAt: base.knottedAt }),
  };
}

function state(threads: Thread[]): ClientState {
  return {
    ready: true,
    me: null,
    threads,
    notifications: [],
    seed: "",
    now: NOW,
    readLanguages: [],
  };
}

afterEach(() => {
  cleanup();
});

describe("threadLangAttrs (Q5)", () => {
  it("maps primary subtags and flags the RTL set", () => {
    expect(threadLangAttrs({ lang: "es" })).toEqual({ lang: "es" });
    expect(threadLangAttrs({ lang: "ar" })).toEqual({ lang: "ar", dir: "rtl" });
    expect(threadLangAttrs({ lang: "fa" })).toEqual({ lang: "fa", dir: "rtl" });
    expect(threadLangAttrs({ lang: "he" })).toEqual({ lang: "he", dir: "rtl" });
    expect(threadLangAttrs({ lang: "en-US" })).toEqual({ lang: "en" });
  });

  it("omits lang entirely when undetermined", () => {
    expect(threadLangAttrs({ lang: "und" })).toEqual({});
    expect(threadLangAttrs({ lang: "" })).toEqual({});
  });
});

describe("thread language in the rendered surfaces (Q5)", () => {
  it("puts lang on the full-thread article and its stitches, dir only for RTL", () => {
    const arabic = thread({ lang: "ar", stitches: [stitch({ id: "s1", text: "من الباب نظرت إلى النهر" })] });
    const client = makeFakeStitchedClient(state([arabic]));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <ThreadView thread={arabic} variant="full" />
        </Toaster>
      </StitchedProvider>,
    );
    const outer = document.querySelector("article");
    expect(outer?.getAttribute("lang")).toBe("ar");
    expect(outer?.getAttribute("dir")).toBe("rtl");
    const inner = document.querySelector("[data-stitch-index='0']");
    expect(inner?.getAttribute("lang")).toBe("ar");
  });

  it("omits lang and dir on undetermined threads", () => {
    const und = thread({ lang: "und" });
    const client = makeFakeStitchedClient(state([und]));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <ThreadView thread={und} variant="card" />
        </Toaster>
      </StitchedProvider>,
    );
    const outer = document.querySelector("article");
    expect(outer?.hasAttribute("lang")).toBe(false);
    expect(outer?.hasAttribute("dir")).toBe(false);
  });
});

describe("untitled card headings (Q10)", () => {
  it("gives an untitled FeedCardView a visually-hidden h2 of the opening words", () => {
    const base = thread({});
    const card = feedCardForThread(base, base.stitches);
    const client = makeFakeStitchedClient(state([base]));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <FeedCardView card={card} />
        </Toaster>
      </StitchedProvider>,
    );
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading.getAttribute("class")).toContain("sr-only");
    expect(heading.textContent).toContain("desde la puerta solo miraba el...");
    expect(document.querySelector("article")?.getAttribute("lang")).toBe("es");
  });

  it("gives an untitled CardThread the same sr-only h2", () => {
    const base = thread({});
    const client = makeFakeStitchedClient(state([base]));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <ThreadView thread={base} variant="card" />
        </Toaster>
      </StitchedProvider>,
    );
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading.getAttribute("class")).toContain("sr-only");
    expect(heading.textContent).toContain("desde la puerta");
  });
});

describe("meta line targets (Q10)", () => {
  it("gives coarse-pointer meta links a full 44px target", () => {
    const base = thread({});
    const client = makeFakeStitchedClient(state([base]));
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <ThreadView thread={base} variant="card" />
        </Toaster>
      </StitchedProvider>,
    );
    const tagLink = screen.getByRole("link", { name: "search #noche" });
    expect(tagLink.getAttribute("class")).toContain("pointer-coarse:min-h-11");
    expect(tagLink.getAttribute("class")).not.toContain("pointer-coarse:py-3");
  });
});
