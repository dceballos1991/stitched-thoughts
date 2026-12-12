import { describe, expect, it } from "vitest";
import type { DigestLine } from "@/lib/notifications/digest";
import {
  DIGEST_STREAM,
  DIGEST_TEMPLATE_KEY,
  buildDigestQueueRow,
  digestDedupeKey,
} from "./digest-build";

// Plan 21 WP-E unit pins: the queue row is the frozen WP-A shape
// (stream digest, template thread-digest, queued), the dedupe key
// follows WP-C's lifecycle convention on the consent HMAC (never a
// writer id), and an empty digest queues nothing. The DB insert
// path is pinned in digest-build.integration.test.ts.

const LINE: DigestLine = {
  kind: "moved",
  threadId: "thread-1",
  stitchId: "stitch-1",
  at: "2026-06-10T09:00:00.000Z",
};

describe("digest queue builder (plan 21 WP-E)", () => {
  it("freezes the stream and template catalogue names", () => {
    expect(DIGEST_STREAM).toBe("digest");
    expect(DIGEST_TEMPLATE_KEY).toBe("thread-digest");
  });

  it("builds a queued row with a minute-truncated schedule", () => {
    const built = buildDigestQueueRow({
      userId: "user-1",
      lines: [LINE],
      scheduledFor: new Date("2026-06-14T20:11:45.678Z"),
      dedupeKey: "lifecycle:thread-digest:hmac-1:2026-06-14",
    });
    expect(built).toEqual({
      userId: "user-1",
      stream: "digest",
      templateKey: "thread-digest",
      dedupeKey: "lifecycle:thread-digest:hmac-1:2026-06-14",
      scheduledFor: "2026-06-14T20:11:00.000Z",
      status: "queued",
      attempts: 0,
    });
  });

  it("queues nothing for an empty digest", () => {
    expect(
      buildDigestQueueRow({
        userId: "user-1",
        lines: [],
        scheduledFor: new Date("2026-06-14T20:11:00.000Z"),
        dedupeKey: "lifecycle:thread-digest:hmac-1:2026-06-14",
      }),
    ).toBeNull();
  });

  it("composes the WP-C dedupe convention from HMAC and spool day", () => {
    expect(digestDedupeKey("hmac-1", "2026-06-14")).toBe(
      "lifecycle:thread-digest:hmac-1:2026-06-14",
    );
  });

  it("refuses malformed spool days and blank HMACs", () => {
    expect(() => digestDedupeKey("hmac-1", "2026-06-14T20:00")).toThrow(/YYYY-MM-DD/);
    expect(() => digestDedupeKey("hmac-1", "")).toThrow(/YYYY-MM-DD/);
    expect(() => digestDedupeKey("", "2026-06-14")).toThrow(/HMAC/);
    expect(() => digestDedupeKey("  ", "2026-06-14")).toThrow(/HMAC/);
  });

  it("refuses a blank dedupe key on a non-empty digest", () => {
    expect(() =>
      buildDigestQueueRow({
        userId: "user-1",
        lines: [LINE],
        scheduledFor: new Date("2026-06-14T20:11:00.000Z"),
        dedupeKey: " ",
      }),
    ).toThrow(/dedupe key/);
  });
});
