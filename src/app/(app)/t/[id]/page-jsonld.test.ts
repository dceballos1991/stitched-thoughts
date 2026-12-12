import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// JSON-LD mode gate (review P4): the structured-data loader must not
// read the real projection on a sim-forced deployment that shares a
// database env, mirroring generateMetadata's sim/preview short-circuit.
const hostRef = vi.hoisted(() => ({ current: "www.stitchedthoughts.com" }));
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

import ThreadRoute from "./page";

const THREAD_ID = "11111111-2222-3333-4444-555555555555";
const PROJECTION = {
  id: THREAD_ID,
  title: "warm milk",
  lang: "en",
  openingText: "marrow added to warm milk at midnight",
  openingSignature: "anonymous",
  openingPenName: null,
  openingDay: "2026-06-09",
  version: "v1",
};

type LoaderFn = (props: {
  params: Promise<{ id: string }>;
}) => Promise<ReactElement>;

/** Unwrap the route's Suspense boundary and run the JSON-LD loader. */
async function renderLoader(): Promise<ReactElement> {
  const params = Promise.resolve({ id: THREAD_ID });
  const route = ThreadRoute({ params });
  const children = (
    route.props as unknown as { children: ReactElement[] }
  ).children;
  const loader = children[0];
  if (loader === undefined) {
    throw new Error("expected a JSON-LD loader child");
  }
  const Loader = loader.type as LoaderFn;
  return Loader({ params });
}

beforeEach(() => {
  hostRef.current = "www.stitchedthoughts.com";
  process.env.DATABASE_URL = "postgres://127.0.0.1/db";
  bodyMock.mockReset();
  projectionMock.mockReset();
  projectionMock.mockResolvedValue(PROJECTION);
});

afterEach(() => {
  delete process.env.DATABASE_URL;
});

describe("ThreadJsonLdLoader mode gate (review P4)", () => {
  it("renders the projection on the canonical host in http mode", async () => {
    const element = await renderLoader();
    const props = element.props as unknown as { projection: unknown };
    expect(props.projection).toBe(PROJECTION);
    expect(projectionMock).toHaveBeenCalledWith(THREAD_ID);
  });

  it("withholds the projection on a sim-forced host sharing a database", async () => {
    hostRef.current = "demo.stitchedthoughts.com";
    const element = await renderLoader();
    const props = element.props as unknown as { projection: unknown };
    expect(props.projection).toBeNull();
    expect(projectionMock).not.toHaveBeenCalled();
  });
});
