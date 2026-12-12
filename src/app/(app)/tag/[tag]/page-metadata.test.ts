import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// SEO-A tag hub metadata (S6): canonical slug or 308; 404 when no
// knotted thread carries the tag; indexable only at three or more
// knotted threads, only in http mode. Sim mode never queries.
const hostRef = vi.hoisted(() => ({ current: "localhost:4482" }));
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

const tagPageMock = vi.hoisted(() => vi.fn());
const tagCountMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reads/seo", () => ({
  getTagPage: tagPageMock,
  getTagKnottedCount: tagCountMock,
}));

import { generateMetadata } from "./page";

const params = (tag: string) => Promise.resolve({ tag });

beforeEach(() => {
  hostRef.current = "localhost:4482";
  process.env.DATABASE_URL = "postgres://127.0.0.1/db";
  tagPageMock.mockReset();
  tagCountMock.mockReset();
});

afterEach(() => {
  delete process.env.DATABASE_URL;
});

describe("tag generateMetadata in http mode", () => {
  it("indexes at three knotted threads with no counts in the tags", async () => {
    tagCountMock.mockResolvedValue(3);
    const metadata = await generateMetadata({ params: params("casa") });
    expect(metadata.title).toBe("#casa");
    expect(metadata.alternates?.canonical).toBe("/tag/casa");
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(JSON.stringify(metadata)).not.toMatch(/\b[3-9]\b/);
  });

  it("renders noindex below three knotted threads", async () => {
    tagCountMock.mockResolvedValue(2);
    const metadata = await generateMetadata({ params: params("casa") });
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  it("is a real 404 when no knotted thread carries the tag", async () => {
    tagCountMock.mockResolvedValue(0);
    await expect(generateMetadata({ params: params("casa") })).rejects.toThrow(
      /NEXT_NOT_FOUND/,
    );
  });

  it("encodes multi-word slugs canonically", async () => {
    tagCountMock.mockResolvedValue(4);
    const metadata = await generateMetadata({
      params: params("pan caliente"),
    });
    expect(metadata.alternates?.canonical).toBe("/tag/pan%20caliente");
    expect(metadata.title).toBe("#pan caliente");
  });
});

describe("tag slug routing (both modes)", () => {
  it("404s a tag that cannot normalize", async () => {
    await expect(generateMetadata({ params: params("!!!") })).rejects.toThrow(
      /NEXT_NOT_FOUND/,
    );
    expect(tagCountMock).not.toHaveBeenCalled();
  });

  it("permanently redirects a non-canonical spelling", async () => {
    await expect(generateMetadata({ params: params("Casa") })).rejects.toThrow(
      /NEXT_REDIRECT/,
    );
    expect(tagCountMock).not.toHaveBeenCalled();
  });
});

describe("tag generateMetadata in sim mode", () => {
  it("never queries and stays noindex", async () => {
    delete process.env.DATABASE_URL;
    const metadata = await generateMetadata({ params: params("casa") });
    expect(tagCountMock).not.toHaveBeenCalled();
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(metadata.title).toBe("#casa");
  });
});
