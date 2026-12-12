// @vitest-environment node
// Rendering through next/og needs a node environment (Satori wasm);
// the font fetch is stubbed to fail so the card renders wordless on
// Satori's bundled Latin font — the same fallback production takes
// when Google Fonts is unreachable.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const hostRef = vi.hoisted(() => ({ current: "www.stitchedthoughts.com" }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => hostRef.current }),
}));

const projectionMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reads/share", () => ({
  getPublicShareProjection: projectionMock,
}));

import {
  genericOgImage,
  ogNotFoundResponse,
  resolveThreadOgImage,
  threadOgImage,
} from "./og-card";

beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.DATABASE_URL;
  hostRef.current = "www.stitchedthoughts.com";
  projectionMock.mockReset();
});

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

async function expectPng(response: Response): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("image/png");
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect([...bytes.slice(0, 4)]).toEqual(PNG_MAGIC);
  expect(bytes.byteLength).toBeGreaterThan(1000);
}

describe("OG cards", () => {
  it("renders a thread card as PNG, never shared-cacheable (review P3)", async () => {
    const response = await threadOgImage({
      title: "warm milk",
      openingText: "marrow added to warm milk at midnight",
      lang: "en",
    });
    await expectPng(response);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("renders the generic card as PNG with the bounded public cache", async () => {
    const response = await genericOgImage();
    await expectPng(response);
    const cache = response.headers.get("cache-control") ?? "";
    expect(cache).toContain("public");
    expect(cache).toContain("max-age=3600");
  });

  it("answers 404 with no-store for a missing or hidden thread", () => {
    const response = ogNotFoundResponse();
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("resolveThreadOgImage mode gate (review P4)", () => {
  const projection = {
    title: "warm milk",
    openingText: "marrow added to warm milk at midnight",
    lang: "en",
  };

  it("404s without reading the projection on a sim-forced host sharing a database", async () => {
    process.env.DATABASE_URL = "postgres://127.0.0.1/db";
    hostRef.current = "demo.stitchedthoughts.com";
    projectionMock.mockResolvedValue(projection);
    const response = await resolveThreadOgImage(
      "11111111-2222-3333-4444-555555555555",
    );
    expect(response.status).toBe(404);
    expect(projectionMock).not.toHaveBeenCalled();
  });

  it("renders the card on the canonical host in http mode", async () => {
    process.env.DATABASE_URL = "postgres://127.0.0.1/db";
    hostRef.current = "www.stitchedthoughts.com";
    projectionMock.mockResolvedValue(projection);
    const response = await resolveThreadOgImage(
      "11111111-2222-3333-4444-555555555555",
    );
    await expectPng(response);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});
