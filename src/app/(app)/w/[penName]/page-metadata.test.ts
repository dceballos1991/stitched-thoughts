import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// SEO-A writer metadata (P0-1): existence-gated on the D-46
// predicate. Nonexistent, unclaimed, never-named and deleted
// writers share one real 404 and the URL segment is never echoed
// into the head. Sim/preview modes stay generic and never query.
const hostRef = vi.hoisted(() => ({ current: "localhost:4482" }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => hostRef.current }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const existsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reads/seo", () => ({
  writerExistsNamed: existsMock,
  getTagPage: vi.fn(),
  getSitemapThreads: vi.fn(),
  getSitemapWriters: vi.fn(),
  getIndexableTags: vi.fn(),
}));
vi.mock("@/lib/reads/profile", () => ({
  getWriterProfilePage: vi.fn(),
}));

import { generateMetadata } from "./page";

const params = (penName: string) => Promise.resolve({ penName });

beforeEach(() => {
  hostRef.current = "localhost:4482";
  process.env.DATABASE_URL = "postgres://127.0.0.1/db";
  existsMock.mockReset();
});

afterEach(() => {
  delete process.env.DATABASE_URL;
});

describe("writer generateMetadata in http mode", () => {
  it("titles an existing writer with the stored pen name, canonically encoded", async () => {
    existsMock.mockResolvedValue(true);
    const metadata = await generateMetadata({
      params: params("moth%20light"),
    });
    expect(metadata.title).toBe("moth light");
    expect(metadata.alternates?.canonical).toBe("/w/moth%20light");
    expect(metadata.description).toBe(
      "named stitches by moth light on stitched thoughts.",
    );
    expect(metadata.robots).toMatchObject({ index: true });
    expect(metadata.openGraph).toMatchObject({ type: "website" });
    // No counts, no stitch text, no stats day in the tags
    // (digits in the %20 canonical encoding are not counts).
    expect(String(metadata.title) + String(metadata.description)).not.toMatch(/\d/);
    expect(JSON.stringify(metadata)).not.toContain("threads stitched");
  });

  it("is the same real 404 for every not-exists reason", async () => {
    existsMock.mockResolvedValue(false);
    await expect(
      generateMetadata({ params: params("nobody") }),
    ).rejects.toThrow(/NEXT_NOT_FOUND/);
    await expect(
      generateMetadata({ params: params("anononly") }),
    ).rejects.toThrow(/NEXT_NOT_FOUND/);
  });

  it("fails closed (generic noindex) when the read throws", async () => {
    existsMock.mockRejectedValue(new Error("database unavailable"));
    const metadata = await generateMetadata({ params: params("moth") });
    expect(metadata.title).toEqual({ absolute: "stitched thoughts" });
    expect(metadata.robots).toMatchObject({ index: false });
    expect(JSON.stringify(metadata)).not.toContain("moth");
  });
});

describe("writer generateMetadata in sim and preview modes", () => {
  it("never queries, never echoes the segment, stays noindex", async () => {
    delete process.env.DATABASE_URL;
    const metadata = await generateMetadata({ params: params("nobody") });
    expect(existsMock).not.toHaveBeenCalled();
    expect(metadata.title).toEqual({ absolute: "stitched thoughts" });
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(JSON.stringify(metadata)).not.toContain("nobody");
  });

  it("never queries on a vercel.app preview host", async () => {
    hostRef.current = "stitched-git-x.vercel.app";
    const metadata = await generateMetadata({ params: params("moth") });
    expect(existsMock).not.toHaveBeenCalled();
    expect(metadata.robots).toMatchObject({ index: false });
  });
});
