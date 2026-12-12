import { describe, expect, it, vi } from "vitest";
import type { PollResponse } from "@/lib/notifications/poll-service";
import { handlePoll } from "./route";

const payload: PollResponse = {
  cursor: null,
  nextCursor: null,
  notifications: [
    {
      id: "notif-1",
      kind: "stitched",
      threadId: "thread-1",
      actorPenName: "marrow",
      stitchId: "stitch-1",
      stitchLead: "from the doorway",
      threadLabel: "label",
      colorSeq: 2,
      createdAt: "2026-06-10T10:00:00.000Z",
      read: false,
    },
  ],
  yourMove: [],
  unreadCount: 1,
};

function request(query = ""): Request {
  return new Request(`http://localhost/api/poll${query}`);
}

describe("GET /api/poll handler", () => {
  it("signed-out gets a generic 401 with the exact cache headers", async () => {
    const response = await handlePoll(request(), {
      resolveSession: async () => null,
      loadPoll: async () => payload,
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe(
      "private, no-cache, no-store",
    );
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(await response.json()).toEqual({ error: "signed-out" });
  });

  it("signed-in passes cursor/limit through and returns the payload", async () => {
    const loadPoll = vi.fn(async () => payload);
    const response = await handlePoll(request("?cursor=abc&limit=500"), {
      resolveSession: async () => ({
        userId: "user-1",
        sessionTokenHash: "hash-1",
      }),
      loadPoll,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "private, no-cache, no-store",
    );
    expect(response.headers.get("vary")).toBe("Cookie");
    // limit=500 clamps to 100 before reaching the service.
    expect(loadPoll).toHaveBeenCalledWith({
      userId: "user-1",
      sessionTokenHash: "hash-1",
      cursor: "abc",
      limit: 100,
    });
    expect(await response.json()).toEqual(payload);
  });

  it("missing limit defaults to 50 and errors stay generic", async () => {
    const loadPoll = vi.fn(async () => payload);
    await handlePoll(request(), {
      resolveSession: async () => ({
        userId: "user-1",
        sessionTokenHash: "hash-1",
      }),
      loadPoll,
    });
    expect(loadPoll).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: null, limit: 50 }),
    );

    const failed = await handlePoll(request(), {
      resolveSession: async () => ({
        userId: "user-1",
        sessionTokenHash: "hash-1",
      }),
      loadPoll: async () => {
        throw new Error("db exploded with secret detail");
      },
    });
    expect(failed.status).toBe(500);
    const bodyText = JSON.stringify(await failed.clone().json());
    expect(bodyText).not.toContain("secret");
    expect(failed.headers.get("cache-control")).toBe(
      "private, no-cache, no-store",
    );
  });
});
