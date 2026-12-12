// WP-C composer test: a not-a-stitch reject keeps the words editable
// and offers the consented second read beside the draft (plan 20).
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedError } from "@/data/errors";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { StitchComposer } from "./stitch-composer";

const NOW = "2026-12-12T09:00:00.000Z";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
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
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
});

afterEach(() => cleanup());

function makeMe(): Me {
  return {
    id: "me-1",
    penName: "moth light",
    keptDates: [],
    wordsUsedToday: 0,
    claimed: true,
    spoolByUnit: { word: 0, char: 0 },
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
  };
}

function makeThread(): Thread {
  return {
    id: "t1",
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: NOW,
    knottedAt: null,
    keptByMe: false,
    strands: [{ endStitchId: "s-other", length: 1, knotted: false }],
    stitches: [
      {
        id: "s-other",
        threadId: "t1",
        parentStitchId: null,
        hand: "hand-other",
        signature: "named",
        penName: "heron",
        isMine: false,
        text: "the ferry was late again",
        createdAt: NOW,
      },
    ],
  };
}

describe("second-read offer (WP-C)", () => {
  it("shows the gentle line plus the offer after a reject, words kept", async () => {
    const thread = makeThread();
    const state: ClientState = {
      ready: true,
      me: makeMe(),
      threads: [thread],
      notifications: [],
      seed: "",
      now: NOW,
      readLanguages: [],
    };
    const client = makeFakeStitchedClient(state);
    client.addStitch = async () => {
      throw new StitchedError("not-a-stitch");
    };
    render(
      <StitchedProvider client={client}>
        <Toaster>
          <StitchComposer thread={thread} />
        </Toaster>
      </StitchedProvider>,
    );
    const user = userEvent.setup();
    const box = screen.getByLabelText("add a stitch") as HTMLTextAreaElement;
    await user.type(box, "still warm water today");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    await waitFor(() =>
      expect(
        screen.getByText("this one doesn't read as a stitch yet. your words are kept."),
      ).toBeTruthy(),
    );
    expect(box.value).toBe("still warm water today");
    expect(screen.getByRole("button", { name: "ask for a second read" })).toBeTruthy();
  });
});
