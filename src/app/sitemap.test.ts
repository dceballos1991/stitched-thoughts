import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// SEO-A sitemap (S2/S4): no URLs in sim/preview modes; http mode
// lists home, legal pages, knotted threads (knot day only),
// named writers and indexable tags on the canonical www host.
const hostRef = vi.hoisted(() => ({ current: "localhost:4482" }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => hostRef.current }),
}));

const threadsMock = vi.hoisted(() => vi.fn());
const writersMock = vi.hoisted(() => vi.fn());
const tagsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reads/seo", () => ({
  getSitemapThreads: threadsMock,
  getSitemapWriters: writersMock,
  getIndexableTags: tagsMock,
}));

import sitemap from "./sitemap";

beforeEach(() => {
  hostRef.current = "localhost:4482";
  process.env.DATABASE_URL = "postgres://127.0.0.1/db";
  threadsMock.mockReset();
  writersMock.mockReset();
  tagsMock.mockReset();
});

afterEach(() => {
  delete process.env.DATABASE_URL;
});

describe("sitemap in http mode", () => {
  it("lists knotted threads, named writers and tags with date-only lastmod", async () => {
    threadsMock.mockResolvedValue([
      { id: "11111111-2222-3333-4444-555555555555", knottedDay: "2026-06-09" },
    ]);
    writersMock.mockResolvedValue(["moth light"]);
    tagsMock.mockResolvedValue(["pan caliente"]);
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain("https://www.stitchedthoughts.com/");
    expect(urls).toContain("https://www.stitchedthoughts.com/about");
    expect(urls).toContain("https://www.stitchedthoughts.com/privacy");
    expect(urls).toContain("https://www.stitchedthoughts.com/safety");
    expect(urls).toContain("https://www.stitchedthoughts.com/terms");
    expect(urls).toContain(
      "https://www.stitchedthoughts.com/t/11111111-2222-3333-4444-555555555555",
    );
    expect(urls).toContain("https://www.stitchedthoughts.com/w/moth%20light");
    expect(urls).toContain("https://www.stitchedthoughts.com/tag/pan%20caliente");
    const threadEntry = entries.find((entry) => entry.url.endsWith("555555555555"));
    expect(threadEntry?.lastModified).toBe("2026-06-09");
    for (const entry of entries) {
      const lastmod = entry.lastModified;
      if (typeof lastmod === "string") {
        expect(lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(lastmod).not.toContain("T");
      }
      expect(entry.url).not.toContain("/me");
      expect(entry.url).not.toContain("/search");
      expect(entry.url).not.toContain("/sign-in");
    }
  });

  it("fails closed to an empty sitemap when the reads throw", async () => {
    threadsMock.mockRejectedValue(new Error("database unavailable"));
    writersMock.mockResolvedValue([]);
    tagsMock.mockResolvedValue([]);
    await expect(sitemap()).resolves.toEqual([]);
  });
});

describe("sitemap in sim and preview modes", () => {
  it("returns no URLs without a database and never queries", async () => {
    delete process.env.DATABASE_URL;
    await expect(sitemap()).resolves.toEqual([]);
    expect(threadsMock).not.toHaveBeenCalled();
    expect(writersMock).not.toHaveBeenCalled();
    expect(tagsMock).not.toHaveBeenCalled();
  });

  it("returns no URLs on a vercel.app preview host", async () => {
    hostRef.current = "stitched-git-x.vercel.app";
    await expect(sitemap()).resolves.toEqual([]);
    expect(threadsMock).not.toHaveBeenCalled();
  });
});
