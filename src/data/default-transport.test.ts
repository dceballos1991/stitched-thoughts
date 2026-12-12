// Plan 19 wire shape: the addStitch Server Action returns
// thread-moved as discriminated data (thrown payloads do not cross
// Server Actions); defaultHttpTransport converts the failure arm
// back into the thrown StitchedError with payload, so the client
// contract never changes shape.
import { describe, expect, it, vi } from "vitest";
import type { Stitch } from "@/domain/types";
import { StitchedError } from "./errors";

const unseen: Stitch[] = [
  {
    id: "stitch-2",
    threadId: "thread-1",
    parentStitchId: "stitch-1",
    hand: "hand-1",
    signature: "named",
    penName: "marrow",
    isMine: false,
    handMark: null,
    text: "the quiet ferry holds another sentence",
    createdAt: "2026-06-10T12:00:00.000Z",
  },
];

const landed: Stitch = {
  id: "stitch-3",
  threadId: "thread-1",
  parentStitchId: "stitch-2",
  hand: "hand-2",
  signature: "named",
  penName: "wren",
  isMine: true,
  handMark: null,
  text: "my words after theirs",
  createdAt: "2026-06-10T12:00:00.000Z",
};

const addStitchAction = vi.fn();
vi.mock("@/data/actions", () => ({
  addStitch: (...args: unknown[]) => addStitchAction(...args),
  openThread: vi.fn(),
  knot: vi.fn(),
  invite: vi.fn(),
  toggleKeep: vi.fn(),
  toggleFollow: vi.fn(),
  block: vi.fn(),
  report: vi.fn(),
  markNotificationsRead: vi.fn(),
  markThreadRead: vi.fn(),
  setReadLanguages: vi.fn(),
}));
vi.mock("@/data/read-actions", () => ({
  fetchFeedPage: vi.fn(),
  fetchThread: vi.fn(),
  fetchProfilePage: vi.fn(),
  fetchHandMarksByIds: vi.fn(),
  getInviteCandidates: vi.fn(),
  fetchSeed: vi.fn(),
  fetchSentInvites: vi.fn(),
  fetchMyAnonymousThreads: vi.fn(),
  getMyStats: vi.fn(),
  getMeState: vi.fn(),
  search: vi.fn(),
  suggestTags: vi.fn(),
}));

import { defaultHttpTransport } from "./http-client";

const input = {
  threadId: "thread-1",
  text: "my kept draft words stay",
  signature: "named" as const,
  clientMutationId: "mutation-wire",
  afterStitchId: "stitch-1",
};

describe("default transport addStitch wire shape (plan 19)", () => {
  it("converts the failure arm back into a thrown StitchedError with payload", async () => {
    addStitchAction.mockResolvedValueOnce({
      ok: false,
      code: "thread-moved",
      newStitches: unseen,
    });
    const transport = defaultHttpTransport();
    const error: unknown = await transport.addStitch(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StitchedError);
    expect((error as StitchedError).code).toBe("thread-moved");
    expect((error as StitchedError).newStitches).toEqual(unseen);
  });

  it("unwraps the success arm to the stitch", async () => {
    addStitchAction.mockResolvedValueOnce({ ok: true, stitch: landed });
    const transport = defaultHttpTransport();
    await expect(transport.addStitch(input)).resolves.toEqual(landed);
  });
});
