import { describe, expect, it } from "vitest";
import {
  isDroppedRoute,
  scrubSentryEvent,
  stripUrlQuery,
} from "./sentry-scrub";

const SECRET_TEXT = "the violet hour stitches back";
const SECRET_EMAIL = "someone@example.invalid";
const SECRET_TOKEN = "raw-magic-token-value";

function baseEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    level: "error",
    exception: {
      values: [
        {
          type: "StitchedError",
          value: `limit failed for ${SECRET_EMAIL}: ${SECRET_TEXT}`,
          stacktrace: {
            frames: [
              {
                filename: "publish.ts?token=" + SECRET_TOKEN,
                vars: { text: SECRET_TEXT, email: SECRET_EMAIL },
              },
            ],
          },
        },
      ],
    },
    request: {
      url: "https://stitchedthoughts.example/thread/abc?token=" + SECRET_TOKEN,
      data: { text: SECRET_TEXT },
      query_string: "q=" + SECRET_TEXT,
      headers: {
        authorization: "Bearer " + SECRET_TOKEN,
        cookie: "session=" + SECRET_TOKEN,
        "x-request-id": "kept",
      },
    },
    extra: { stitch: SECRET_TEXT, email: SECRET_EMAIL },
    breadcrumbs: [{ message: SECRET_TEXT }],
    user: { id: "writer-123", email: SECRET_EMAIL },
    message: SECRET_TEXT,
    contexts: {
      trace: { data: { url: "https://x.example/t/1?q=" + SECRET_TEXT } },
    },
    tags: { writerId: "writer-123", route: "publish" },
    ...overrides,
  };
}

describe("isDroppedRoute", () => {
  it("matches the plan globs on pathnames", () => {
    expect(isDroppedRoute("/compose")).toBe(true);
    expect(isDroppedRoute("/compose/new")).toBe(true);
    expect(isDroppedRoute("/search?q=violet")).toBe(true);
    expect(isDroppedRoute("/search")).toBe(true);
    expect(isDroppedRoute("/sign-in/continue")).toBe(true);
    expect(isDroppedRoute("/sign-in")).toBe(true);
    expect(isDroppedRoute("/thread/abc")).toBe(false);
    expect(isDroppedRoute("https://x.example/compose?draft=1")).toBe(true);
  });
});

describe("stripUrlQuery", () => {
  it("cuts query and fragment, keeps origin and path", () => {
    expect(stripUrlQuery("https://x.example/a/b?q=1#frag")).toBe(
      "https://x.example/a/b",
    );
    expect(stripUrlQuery("/search?q=violet")).toBe("/search");
  });
});

describe("scrubSentryEvent", () => {
  it("captures error code and name only, never the error text", () => {
    const event = baseEvent();
    const out = scrubSentryEvent(event);
    expect(out).not.toBeNull();
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain(SECRET_TEXT);
    expect(serialized).not.toContain(SECRET_EMAIL);
    expect(serialized).not.toContain(SECRET_TOKEN);
    expect(serialized).toContain("StitchedError");
  });

  it("strips request data, extra, user, breadcrumbs, and secret headers", () => {
    const out = scrubSentryEvent(baseEvent()) as Record<string, unknown>;
    const request = out["request"] as Record<string, unknown>;
    expect(request["data"]).toBeUndefined();
    expect(request["query_string"]).toBeUndefined();
    expect(request["url"]).toBe("https://stitchedthoughts.example/thread/abc");
    const headers = request["headers"] as Record<string, unknown>;
    expect(headers["authorization"]).toBeUndefined();
    expect(headers["cookie"]).toBeUndefined();
    expect(headers["x-request-id"]).toBe("kept");
    expect(out["extra"]).toBeUndefined();
    expect(out["breadcrumbs"]).toBeUndefined();
    expect(out["user"]).toBeUndefined();
    expect(out["message"]).toBeUndefined();
  });

  it("removes every sensitive key at any depth, case-insensitively", () => {
    const event = baseEvent({
      contexts: {
        deep: {
          nested: {
            WriterId: "w1",
            HANDMARK: { strokes: [1, 2] },
            MutationId: "m1",
            credential: "c1",
            penName: "someone",
            query: "violet",
            plain: "kept",
          },
        },
      },
    });
    const out = scrubSentryEvent(event) as Record<string, unknown>;
    const nested = (
      (out["contexts"] as Record<string, unknown>)["deep"] as Record<
        string,
        unknown
      >
    )["nested"] as Record<string, unknown>;
    expect(nested).toEqual({ plain: "kept" });
    const tags = out["tags"] as Record<string, unknown>;
    expect(tags["writerId"]).toBeUndefined();
    expect(tags["route"]).toBe("publish");
  });

  it("drops frame locals and cuts query strings from frame filenames", () => {
    const out = scrubSentryEvent(baseEvent()) as Record<string, unknown>;
    const values = (out["exception"] as Record<string, unknown>)[
      "values"
    ] as Array<Record<string, unknown>>;
    const stacktrace = values[0]?.["stacktrace"] as Record<string, unknown>;
    const frames = stacktrace["frames"] as Array<Record<string, unknown>>;
    expect(frames[0]?.["vars"]).toBeUndefined();
    expect(frames[0]?.["filename"]).toBe("publish.ts");
  });

  it("drops client events wholesale on compose, search, and sign-in routes", () => {
    for (const url of [
      "https://x.example/compose",
      "https://x.example/compose/new-stitch",
      "https://x.example/search?q=" + SECRET_TEXT,
      "https://x.example/sign-in/continue?token=" + SECRET_TOKEN,
    ]) {
      const event = baseEvent({
        request: { url, headers: {} },
      });
      expect(scrubSentryEvent(event)).toBeNull();
    }
  });

  it("keeps events for ordinary routes", () => {
    const event = baseEvent({
      request: { url: "https://x.example/t/abc", headers: {} },
    });
    expect(scrubSentryEvent(event)).not.toBeNull();
  });
});
