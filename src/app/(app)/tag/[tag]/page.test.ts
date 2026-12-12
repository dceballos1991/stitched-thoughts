import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Cache Components regression (seo int): the hub loader buckets by
// the current minute, so the page must await io() before the read
// and pass the date in. Without the io() gate the runtime
// prerender logged a sync-IO `new Date()` error per request; the
// loader itself reads no clock when given a date.
const hostRef = vi.hoisted(() => ({ current: "localhost:4486" }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => hostRef.current }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  permanentRedirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));

const ioMock = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ io: ioMock }));

const tagPageMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reads/seo", () => ({
  getTagPage: tagPageMock,
  getTagKnottedCount: vi.fn(),
}));

import TagRoute from "./page";
import { TagPage } from "./tag-page";

type TagParams = Promise<{ tag: string }>;
type ResolvedTagFn = (props: { params: TagParams }) => Promise<ReactElement>;

/** Unwrap the route's Suspense boundary and run the hole directly. */
async function renderResolved(tag: string): Promise<ReactElement> {
  const params: TagParams = Promise.resolve({ tag });
  const route = TagRoute({ params });
  const inner = (route.props as unknown as { children: ReactElement })
    .children;
  const ResolvedTag = inner.type as ResolvedTagFn;
  return ResolvedTag({ params });
}

beforeEach(() => {
  hostRef.current = "localhost:4486";
  process.env.DATABASE_URL = "postgres://127.0.0.1/db";
  ioMock.mockReset();
  ioMock.mockResolvedValue(undefined);
  tagPageMock.mockReset();
});

afterEach(() => {
  delete process.env.DATABASE_URL;
});

describe("tag hub request-time clock (cacheComponents)", () => {
  it("awaits io() before the hub read and passes the date in", async () => {
    tagPageMock.mockResolvedValue({
      knottedCount: 3,
      threads: [{ id: "t1", label: "a thread.", knottedDay: "2026-06-09" }],
    });
    const before = Date.now();
    const result = await renderResolved("casa");
    const after = Date.now();

    expect(ioMock).toHaveBeenCalledTimes(1);
    expect(tagPageMock).toHaveBeenCalledTimes(1);
    expect(ioMock.mock.invocationCallOrder[0]).toBeLessThan(
      tagPageMock.mock.invocationCallOrder[0] ?? Infinity,
    );
    const [tag, deps] = tagPageMock.mock.calls[0] as [
      string,
      { now: Date },
    ];
    expect(tag).toBe("casa");
    expect(deps.now).toBeInstanceOf(Date);
    expect(deps.now.getTime()).toBeGreaterThanOrEqual(before);
    expect(deps.now.getTime()).toBeLessThanOrEqual(after);
    expect(result.type).toBe("section");
  });

  it("sim mode renders the client island without io() or a hub read", async () => {
    delete process.env.DATABASE_URL;
    const result = await renderResolved("casa");
    expect(ioMock).not.toHaveBeenCalled();
    expect(tagPageMock).not.toHaveBeenCalled();
    expect(result.type).toBe(TagPage);
  });

  it("a hub read failure still falls back to the client island", async () => {
    tagPageMock.mockRejectedValue(new Error("db down"));
    const result = await renderResolved("casa");
    expect(result.type).toBe(TagPage);
  });
});
