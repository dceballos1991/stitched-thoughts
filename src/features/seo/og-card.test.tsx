// @vitest-environment node
// Rendering through next/og needs a node environment (Satori wasm);
// the font fetch is stubbed to fail so the card renders wordless on
// Satori's bundled Latin font — the same fallback production takes
// when Google Fonts is unreachable.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { genericOgImage, ogNotFoundResponse, threadOgImage } from "./og-card";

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
});

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

async function expectPng(response: Response): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("image/png");
  const cache = response.headers.get("cache-control") ?? "";
  expect(cache).toContain("public");
  expect(cache).toContain("max-age=3600");
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect([...bytes.slice(0, 4)]).toEqual(PNG_MAGIC);
  expect(bytes.byteLength).toBeGreaterThan(1000);
}

describe("OG cards", () => {
  it("renders a thread card as PNG with a bounded cache lifetime", async () => {
    await expectPng(
      await threadOgImage({
        title: "warm milk",
        openingText: "marrow added to warm milk at midnight",
        lang: "en",
      }),
    );
  });

  it("renders the generic card as PNG", async () => {
    await expectPng(await genericOgImage());
  });

  it("answers 404 with no-store for a missing or hidden thread", () => {
    const response = ogNotFoundResponse();
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
