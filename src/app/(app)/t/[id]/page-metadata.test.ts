import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicThreadBody } from "@/lib/reads/thread-body";

// Thread metadata (SEO-A + SEO-B integrated): http mode reads the
// cached public body (the real-404 gate) and the share projection
// (headline, excerpt, locale, versioned image paths); a null
// projection (first-minute opening) falls back to the body-derived
// head with no image override. Sim/preview modes never touch the
// database and return the generic noindex title. No pen name, hand
// or timestamp may enter the tags.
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

const projectionMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reads/share", () => ({
  getPublicShareProjection: projectionMock,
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
        parentStitchId: null,
        hand: "hand-random-1",
        signature: "anonymous",
        penName: null,
        text: "from the doorway i had only watched the rain come down hard.",
        handMarkId: null,
        createdAt: "2026-06-09T09:00:00.000Z",
      },
    ],
    knottedEndIds: [],
    ...overrides,
  };
}

const params = () => Promise.resolve({ id: THREAD_ID });

beforeEach(() => {
  hostRef.current = "localhost:4482";
  process.env.DATABASE_URL = "postgres://127.0.0.1/db";
  bodyMock.mockReset();
  projectionMock.mockReset();
  projectionMock.mockResolvedValue(null);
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
    // Null projection: no image override, no article times, no authors.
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

  it("shapes social fields from the share projection when it exists", async () => {
    bodyMock.mockResolvedValue(body({ lang: "es" }));
    projectionMock.mockResolvedValue({
      id: THREAD_ID,
      title: null,
      lang: "es",
      openingText: "from the doorway i had only watched the rain come down hard.",
      openingSignature: "anonymous",
      openingPenName: null,
      openingDay: "2026-06-09",
      version: "abc123version",
    });
    const metadata = await generateMetadata({ params: params() });
    expect(metadata.title).toBe("from the doorway i had only...");
    expect(metadata.description).toBe(
      "from the doorway i had only watched the rain come down hard.",
    );
    const og = metadata.openGraph as {
      locale?: string;
      images?: { url: string; width: number; height: number; type: string }[];
    };
    expect(og.locale).toBe("es_ES");
    expect(og.images).toHaveLength(1);
    expect(og.images?.[0]?.url).toContain(`/t/${THREAD_ID}/opengraph-image-`);
    expect(og.images?.[0]?.url).toContain("?v=abc123version");
    expect(og.images?.[0]).toMatchObject({
      width: 1200,
      height: 630,
      type: "image/png",
    });
    const twitter = metadata.twitter as {
      images?: { url: string }[];
    };
    expect(twitter.images?.[0]?.url).toContain(`/t/${THREAD_ID}/twitter-image-`);
    expect(twitter.images?.[0]?.url).toContain("?v=abc123version");
    expect(JSON.stringify(metadata)).not.toContain("published_time");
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
    expect(projectionMock).not.toHaveBeenCalled();
    expect(metadata.title).toEqual({ absolute: "stitched thoughts" });
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  it("never queries on a vercel.app preview host", async () => {
    hostRef.current = "stitched-git-x.vercel.app";
    const metadata = await generateMetadata({ params: params() });
    expect(bodyMock).not.toHaveBeenCalled();
    expect(projectionMock).not.toHaveBeenCalled();
    expect(metadata.robots).toMatchObject({ index: false });
  });
});
