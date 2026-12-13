import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Me } from "@/domain/types";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { Toaster } from "@/ui";
import { AboutLetter } from "./about-letter";
import { metadata } from "@/app/(app)/about/page";

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push }) }));

afterEach(() => {
  cleanup();
});

beforeAll(() => {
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
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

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

function renderAbout(): ReturnType<typeof render> {
  const state: ClientState = {
    ready: true,
    me: makeMe(),
    threads: [],
    notifications: [],
    seed: "glove",
    seedGloss: null,
    dailyLine: null,
    now: "2026-12-13T12:00:00.000Z",
    readLanguages: [],
  };
  const client = makeFakeStitchedClient(state);
  const ui: ReactNode = (
    <StitchedProvider client={client}>
      <AboutLetter />
      <Toaster />
    </StitchedProvider>
  );
  return render(ui);
}

describe("AboutLetter (final copy)", () => {
  it("carries the three headings and foxdi3's own first-person intro", () => {
    renderAbout();

    expect(screen.getByRole("heading", { level: 1, name: "about." })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "how it works." })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "why it works this way." })).toBeTruthy();
    expect(screen.getByText("i made stitched thoughts because i want to become a better writer.")).toBeTruthy();
    expect(
      screen.getByText("the only way i know is to write every day, somewhere nobody is keeping score."),
    ).toBeTruthy();
    expect(screen.getByText("so this is that place. a little writing, every day, with strangers or alone.")).toBeTruthy();
    expect(screen.getByText("— foxdi3")).toBeTruthy();
  });

  it("states how it works and every why, word for word", () => {
    renderAbout();

    expect(screen.getByText("you get 100 words a day.")).toBeTruthy();
    expect(
      screen.getByText("spend them starting a thread, or adding a stitch of 1 to 50 words to someone else's."),
    ).toBeTruthy();
    expect(screen.getByText("reading is free. writing needs only a pen name.")).toBeTruthy();

    const why: [string, string][] = [
      ["100 words a day.", "it resets at midnight and never carries over."],
      ["a stitch stays.", "once added, it can't be edited or deleted."],
      ["you take turns.", "at most two per thread."],
      ["no likes, no comments, no public counts.", "keep is a bookmark only you can see."],
      ["named or anonymous.", "anonymous is never linked back to you"],
      ["today's line and the seed word.", "both are optional."],
      ["kept days, and rest days.", "two rest days a month cover a missed day."],
      ["strands.", "the thread splits into strands, up to three"],
      ["knots.", "a strand ends at eight stitches or 500 words. the opener can end it sooner, once there are three."],
      ["your hand mark.", "it signs your named stitches, the way a signature would."],
      ["the word garden.", "nothing you type there is published or leaves your device."],
    ];
    for (const [label, body] of why) {
      expect(screen.getByRole("heading", { name: label })).toBeTruthy();
      expect(screen.getByText(new RegExp(body.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeTruthy();
    }
  });

  it("never speaks for a 'we' and carries no exclamation", () => {
    const { container } = renderAbout();
    expect(container.textContent).not.toContain("!");
    expect(screen.queryByText(/\bwe\b/i)).toBeNull();
    expect(container.textContent).not.toContain("makers");
  });

  it("ends with the compose entry, the garden door and a quiet colophon", () => {
    renderAbout();

    expect(screen.getByText("that's all of it.")).toBeTruthy();
    /* The primary entry is the home compose button itself: a button
       that opens the new-thread sheet, not a link home. */
    expect(screen.getByRole("button", { name: /start a thread/ })).toBeTruthy();
    const garden = screen.getByRole("link", { name: /open the word garden/ });
    expect(garden.getAttribute("href")).toBe("/garden");

    expect(screen.getByRole("link", { name: "privacy." }).getAttribute("href")).toBe("/privacy");
    expect(screen.getByRole("link", { name: "safety." }).getAttribute("href")).toBe("/safety");
    expect(screen.getByRole("link", { name: "terms." }).getAttribute("href")).toBe("/terms");
    expect(screen.getByText("about.", { selector: "span" })).toBeTruthy();
  });
});

describe("/about metadata", () => {
  it("carries title, description, canonical and social fields", () => {
    expect(metadata.title).toBe("about");
    expect(metadata.description).toContain("why stitched thoughts exists");
    expect(metadata.alternates?.canonical).toBe("/about");
    expect(metadata.openGraph).toMatchObject({ url: "/about", siteName: "stitched thoughts" });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
  });
});
