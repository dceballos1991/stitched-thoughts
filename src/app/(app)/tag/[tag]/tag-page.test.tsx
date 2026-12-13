import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState, Thread } from "@/domain/types";
import { TagPage } from "./tag-page";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
}));

const NOW = "2026-12-11T12:00:00.000Z";

const knotted: Thread = {
  id: "t-tag-1",
  form: "fragment",
  title: "tagged words",
  seed: null,
  tags: ["loom"],
  lang: "en",
  dailyLineId: null,
  dailyLineHead: null,
  createdAt: NOW,
  knottedAt: NOW,
  keptByMe: false,
  stitches: [
    {
      id: "s1",
      threadId: "t-tag-1",
      parentStitchId: null,
      hand: "hand-1",
      signature: "anonymous",
      penName: null,
      isMine: false,
      text: "Woven and done.",
      createdAt: NOW,
    },
  ],
  strands: [{ endStitchId: "s1", length: 1, knotted: true }],
};

function makeState(partial: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: null,
    threads: [],
    notifications: [],
    seed: "tide",
    now: NOW,
    readLanguages: [],
    ...partial,
  };
}

afterEach(() => cleanup());

describe("TagPage (perf-nav P2/P4)", () => {
  it("renders known threads from the snapshot before the provider settles", () => {
    const client = makeFakeStitchedClient(makeState({ ready: false, threads: [knotted] }));
    render(
      <StitchedProvider client={client}>
        <TagPage tag="loom" />
      </StitchedProvider>,
    );
    expect(screen.getByRole("link", { name: "tagged words" })).toBeTruthy();
    expect(document.querySelector('[data-shell="tag"]')).toBeNull();
  });

  it("lists only-open threads with no empty-state line above them", () => {
    const openOnly: Thread = { ...knotted, id: "t-tag-2", knottedAt: null };
    const client = makeFakeStitchedClient(makeState({ threads: [openOnly] }));
    render(
      <StitchedProvider client={client}>
        <TagPage tag="loom" />
      </StitchedProvider>,
    );
    expect(screen.getByRole("link", { name: "tagged words" })).toBeTruthy();
    expect(screen.queryByText(/nothing knotted under/)).toBeNull();
  });

  it("stands in the tag shell while nothing is known, never blank", () => {
    const client = makeFakeStitchedClient(makeState({ ready: false, threads: [] }));
    render(
      <StitchedProvider client={client}>
        <TagPage tag="loom" />
      </StitchedProvider>,
    );
    expect(document.querySelector('[data-shell="tag"]')).toBeTruthy();
  });
});
