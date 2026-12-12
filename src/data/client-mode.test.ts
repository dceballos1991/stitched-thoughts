import { describe, expect, it } from "vitest";
import { resolveClientMode } from "./client-mode";

describe("resolveClientMode (server-decided provider, D-43)", () => {
  it("selects http when DATABASE_URL is configured", () => {
    expect(
      resolveClientMode({ DATABASE_URL: "postgres://app_runtime:x@127.0.0.1:5432/db" }),
    ).toBe("http");
  });

  it("selects sim when no backend env is configured", () => {
    expect(resolveClientMode({})).toBe("sim");
    expect(resolveClientMode({ DATABASE_URL: "" })).toBe("sim");
    expect(resolveClientMode({ DATABASE_URL: "   " })).toBe("sim");
  });

  it("demo flag forces sim even with a database configured", () => {
    expect(
      resolveClientMode({
        DATABASE_URL: "postgres://app_runtime:x@127.0.0.1:5432/db",
        NEXT_PUBLIC_ENABLE_SIM: "1",
      }),
    ).toBe("sim");
  });

  it("demo host forces sim even with a database configured", () => {
    expect(
      resolveClientMode(
        { DATABASE_URL: "postgres://app_runtime:x@127.0.0.1:5432/db" },
        "demo.stitchedthoughts.com",
      ),
    ).toBe("sim");
    expect(
      resolveClientMode(
        { DATABASE_URL: "postgres://app_runtime:x@127.0.0.1:5432/db" },
        "stitchedthoughts.com",
      ),
    ).toBe("http");
    // Hostnames are case-insensitive (review P5): DEMO is the demo host.
    expect(
      resolveClientMode(
        { DATABASE_URL: "postgres://app_runtime:x@127.0.0.1:5432/db" },
        "DEMO.stitchedthoughts.com:443",
      ),
    ).toBe("sim");
  });
});
