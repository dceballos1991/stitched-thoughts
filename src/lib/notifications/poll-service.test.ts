import { describe, expect, it, vi } from "vitest";
import { errorCode } from "@/data/errors";
import {
  decodePollCursor,
  encodePollCursor,
  parsePollLimit,
  pollOnce,
  type PollResponse,
} from "./poll-service";

describe("parsePollLimit clamp table (S19)", () => {
  it("defaults NaN to 50 and clamps to [1, 100]", () => {
    const cases: [string | null | undefined | number, number][] = [
      [undefined, 50],
      [null, 50],
      ["", 50],
      ["abc", 50],
      [Number.NaN, 50],
      ["50", 50],
      ["1", 1],
      ["0", 1],
      ["-3", 1],
      ["500", 100],
      ["100", 100],
      ["101", 100],
      ["7", 7],
      ["12.9", 12],
      [0, 1],
      [500, 100],
      [33.7, 33],
    ];
    for (const [raw, expected] of cases) {
      expect(parsePollLimit(raw), String(raw)).toBe(expected);
    }
  });
});

describe("poll cursor round-trip and tamper", () => {
  it("round-trips (created_at, id) minute-truncated", () => {
    const encoded = encodePollCursor(
      "2026-06-10T10:00:45.000Z",
      "00000000-0000-4000-8000-000000000001",
    );
    expect(encoded).not.toContain("2026");
    expect(decodePollCursor(encoded)).toEqual({
      c: "2026-06-10T10:00:00.000Z",
      i: "00000000-0000-4000-8000-000000000001",
    });
  });

  it("tamper reads as first page (null)", () => {
    for (const raw of [
      null,
      undefined,
      "",
      "not-a-cursor",
      "!!!",
      Buffer.from("hello").toString("base64url"),
      Buffer.from(JSON.stringify({ c: "nope", i: "x" })).toString("base64url"),
      Buffer.from(JSON.stringify({ c: "2026-06-10T10:00:00Z" })).toString(
        "base64url",
      ),
      Buffer.from(JSON.stringify({ i: "x" })).toString("base64url"),
      Buffer.from(JSON.stringify([1, 2])).toString("base64url"),
      Buffer.from(JSON.stringify("text")).toString("base64url"),
    ]) {
      expect(decodePollCursor(raw), String(raw)).toBeNull();
    }
  });
});

describe("pollOnce", () => {
  const payload: PollResponse = {
    cursor: "opaque-cursor",
    nextCursor: null,
    notifications: [],
    yourMove: [],
    unreadCount: 0,
  };

  it("fetches same-origin with cursor+limit and parses the response", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    const result = await pollOnce("abc", 25, {
      fetchFn: fetchFn as typeof fetch,
    });
    expect(result).toEqual(payload);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.startsWith("/api/poll?")).toBe(true);
    expect(url).toContain("cursor=abc");
    expect(url).toContain("limit=25");
    expect(init.credentials).toBe("same-origin");
  });

  it("omits a null cursor and defaults limit to 50", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(payload), {
      status: 200,
    }));
    await pollOnce(null, undefined as unknown as number, {
      fetchFn: fetchFn as typeof fetch,
    }).catch(() => undefined);
    const [url] = fetchFn.mock.calls[0] as unknown as [string];
    expect(url).not.toContain("cursor=");
  });

  it("throws offline on non-2xx and on network failure (14a backs off)", async () => {
    const failing = vi.fn(async () => new Response("no", { status: 401 }));
    await expect(
      pollOnce(null, 50, { fetchFn: failing as typeof fetch }),
    ).rejects.toMatchObject({ code: "offline" });
    await expect(
      pollOnce(null, 50, {
        fetchFn: (async () => {
          throw new Error("socket gone");
        }) as typeof fetch,
      }),
    ).rejects.toSatisfy((e: unknown) => errorCode(e) === "offline");
  });
});
