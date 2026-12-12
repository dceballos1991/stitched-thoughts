import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicThreadBody } from "@/lib/reads/thread-body";

// SEO-A thread metadata (P0-1/P0-2): http mode reads the cached
// public body; missing/hidden is a real 404; sim/preview modes
// never touch the database and return the generic noindex title.
// OpenGraph images stay unset here (the file convention is
// SEO-B's), and no pen name, hand or timestamp may enter the tags.
const hostRef = vi.hoisted(() => ({ current: "localhost:4482" }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => hostRef.current }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const bodyMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reads/thread-body", () => ({
  getPublicThreadBody: bodyMock,
}));

import { generateMetadata } from "./page";

const THREAD_ID = "11111111-2222-3333-4444-555555555555";

function body(overrides: Partial<PublicThreadBody> = {}): PublicThreadBody {
  return {
    id: THREAD_ID,
    form: "fragment",
    title: null,
    lang: "en",
    seed: null,
    tags: ["casa"],
    createdAt: "2026-06-09T09:00:00.000Z",
    knottedAt: null,
    stitches: [
      {
        id: "st-1",
        hand: "hand-random-1",
        signature: "anonymous",
        penName: null,
        text: "from the doorway i had only watched the rain come down hard.",
        handMarkId: null,
        createdAt: "2026-06-09T09:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

const params = () => Promise.resolve({ id: THREAD_ID });

beforeEach(() => {
  hostRef.current = "localhost:4482";
  process.env.DATABASE_URL = "postgres://127.0.0.1/db";
  bodyMock.mockReset();
});

afterEach(() => {
  delete process.env.DATABASE_URL;
});

describe("thread generateMetadata in http mode", () => {
  it("titles from the opening words and canonicalises the bare path", async () => {
    bodyMock.mockResolvedValue(body());
    const metadata = await generateMetadata({ params: params() });
    expect(metadata.title).toBe("from the doorway i had only...");
    expect(metadata.description).toContain("from the doorway");
    expect(metadata.alternates?.canonical).toBe(`/t/${THREAD_ID}`);
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.openGraph).toMatchObject({
      type: "website",
      url: `/t/${THREAD_ID}`,
      locale: "en_US",
    });
    // No image override, no article times, no authors.
    const og = metadata.openGraph as Record<string, unknown>;
    expect(og.images).toBeUndefined();
    expect(JSON.stringify(metadata)).not.toContain("published_time");
    expect(JSON.stringify(metadata)).not.toContain("hand-random-1");
  });

  it("uses the thread title and the thread language locale", async () => {
    bodyMock.mockResolvedValue(body({ title: "el faro", lang: "es" }));
    const metadata = await generateMetadata({ params: params() });
    expect(metadata.title).toBe("el faro");
    expect(metadata.openGraph).toMatchObject({ locale: "es_ES" });
  });

  it("never puts a named opening's pen name in the head", async () => {
    const named = body();
    named.stitches = [
      {
        ...named.stitches[0]!,
        signature: "named",
        penName: "secretpen",
        text: "quiet words from a named hand today.",
      },
    ];
    bodyMock.mockResolvedValue(named);
    const metadata = await generateMetadata({ params: params() });
    expect(JSON.stringify(metadata)).not.toContain("secretpen");
  });

  it("is a real 404 for a missing or hidden thread", async () => {
    bodyMock.mockResolvedValue(null);
    await expect(generateMetadata({ params: params() })).rejects.toThrow(
      /NEXT_NOT_FOUND/,
    );
  });

  it("fails closed (generic noindex) when the read throws", async () => {
    bodyMock.mockRejectedValue(new Error("database unavailable"));
    const metadata = await generateMetadata({ params: params() });
    expect(metadata.title).toEqual({ absolute: "stitched thoughts" });
    expect(metadata.robots).toMatchObject({ index: false });
  });
});

describe("thread generateMetadata in sim and preview modes", () => {
  it("never queries and stays generic noindex without a database", async () => {
    delete process.env.DATABASE_URL;
    const metadata = await generateMetadata({ params: params() });
    expect(bodyMock).not.toHaveBeenCalled();
    expect(metadata.title).toEqual({ absolute: "stitched thoughts" });
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  it("never queries on a vercel.app preview host", async () => {
    hostRef.current = "stitched-git-x.vercel.app";
    const metadata = await generateMetadata({ params: params() });
    expect(bodyMock).not.toHaveBeenCalled();
    expect(metadata.robots).toMatchObject({ index: false });
  });
});
