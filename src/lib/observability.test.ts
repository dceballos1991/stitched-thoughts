import { beforeEach, describe, expect, it, vi } from "vitest";

const captureEvent = vi.fn();

vi.mock("@sentry/nextjs", () => ({
  captureEvent: (event: unknown) => captureEvent(event),
}));

import { captureServerError } from "./observability";

const SECRET_TEXT = "the violet hour stitches back";
const SECRET_EMAIL = "someone@example.invalid";

beforeEach(() => {
  captureEvent.mockClear();
});

describe("captureServerError", () => {
  it("sends error name and code only, never the thrown text", () => {
    const thrown = new Error(
      `insert failed email=${SECRET_EMAIL} text=${SECRET_TEXT}`,
    );
    thrown.name = "StitchedError";
    captureServerError(thrown, { route: "publish-stitch", code: "too-long" });

    expect(captureEvent).toHaveBeenCalledTimes(1);
    const event = captureEvent.mock.calls[0]?.[0] as Record<string, unknown>;
    const serialized = JSON.stringify(event);
    expect(serialized).not.toContain(SECRET_TEXT);
    expect(serialized).not.toContain(SECRET_EMAIL);
    expect(serialized).toContain("StitchedError");
    expect(serialized).toContain("too-long");
    expect(serialized).toContain("publish-stitch");
  });

  it("falls back to a safe code carried on the thrown value", () => {
    const thrown = Object.assign(new Error("hidden detail"), {
      code: "rate-limited",
    });
    captureServerError(thrown, { job: "nightly-stats" });
    const event = captureEvent.mock.calls[0]?.[0] as Record<string, unknown>;
    const tags = event["tags"] as Record<string, unknown>;
    expect(tags["code"]).toBe("rate-limited");
    expect(tags["job"]).toBe("nightly-stats");
    expect(JSON.stringify(event)).not.toContain("hidden detail");
  });

  it("drops context values outside the allowlist shapes", () => {
    captureServerError(new Error("boom"), {
      route: "/compose?text=" + SECRET_TEXT,
      code: "bad code with spaces and " + SECRET_TEXT,
    });
    const event = captureEvent.mock.calls[0]?.[0] as Record<string, unknown>;
    const serialized = JSON.stringify(event);
    expect(serialized).not.toContain(SECRET_TEXT);
    expect(serialized).not.toContain("boom");
  });

  it("names non-Error throws without reading their content", () => {
    captureServerError(SECRET_TEXT);
    captureServerError(null);
    expect(captureEvent).toHaveBeenCalledTimes(2);
    const first = captureEvent.mock.calls[0]?.[0] as Record<string, unknown>;
    const serialized = JSON.stringify(first);
    expect(serialized).toContain("UnknownError");
    expect(serialized).not.toContain(SECRET_TEXT);
  });
});
