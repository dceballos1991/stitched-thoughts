// Plan 05 unit suite: errors-map (each trigger/constraint failure ->
// expected code), forbidden-character corpus, countBucket delegation
// to plan 13's mapper, and title-validator delegation to plan 04.
import { describe, expect, it } from "vitest";
import { StitchedError } from "@/data/errors";
import { countBucket } from "@/lib/analytics";
import {
  asStitchedError,
  mapWriteError,
  ReplayConflictError,
  SpoolExhaustedError,
} from "./errors-map";
import {
  localDateInTimezone,
  validateOpenTitle,
  validatePublishText,
} from "./stitch";

describe("mapWriteError", () => {
  it("maps the spool upsert no-row to no-words", () => {
    expect(mapWriteError(new SpoolExhaustedError())).toBe("no-words");
  });

  it("maps the author-link replay signal to the internal refusal (runPublish re-selects first)", () => {
    expect(mapWriteError(new ReplayConflictError())).toBe("not-allowed");
  });

  it("passes deliberate StitchedErrors through", () => {
    expect(mapWriteError(new StitchedError("twice-in-row"))).toBe("twice-in-row");
    expect(mapWriteError(new StitchedError("signed-out"))).toBe("signed-out");
  });

  it("passes the plan-20 codes through only as deliberate StitchedErrors", () => {
    expect(mapWriteError(new StitchedError("not-a-stitch"))).toBe("not-a-stitch");
    expect(mapWriteError(new StitchedError("second-read"))).toBe("second-read");
    // No DB failure shape ever maps to either moderation code (D-53).
    const shapes: unknown[] = [
      { code: "23505" },
      { code: "23503" },
      { code: "42501" },
      { code: "22023", message: "check violation" },
      { code: "23514", message: "moderation_attempts_disposition_shape" },
      new Error("not-a-stitch"),
      new Error("second-read"),
    ];
    for (const shape of shapes) {
      const mapped = mapWriteError(shape);
      expect(mapped).not.toBe("not-a-stitch");
      expect(mapped).not.toBe("second-read");
    }
    expect(asStitchedError(new StitchedError("not-a-stitch"), "add-stitch").code).toBe(
      "not-a-stitch",
    );
    expect(asStitchedError(new StitchedError("second-read"), "add-stitch").code).toBe(
      "second-read",
    );
  });

  it("maps unique violations by constraint", () => {
    expect(
      mapWriteError({ code: "23505", constraint_name: "reports_open_stitch_unique" }),
    ).toBe("not-allowed");
    expect(
      mapWriteError({ code: "23505", constraint_name: "reports_open_mark_unique" }),
    ).toBe("not-allowed");
    expect(
      mapWriteError({ code: "23505", constraint_name: "stitches_thread_seq_unique" }),
    ).toBe("twice-in-row");
    expect(mapWriteError({ code: "23505", constraint_name: "some_other_unique" })).toBe(
      "not-allowed",
    );
  });

  it("maps foreign-key, missing-row, and bad-uuid failures to not-found", () => {
    expect(mapWriteError({ code: "23503" })).toBe("not-found");
    expect(mapWriteError({ code: "P0002" })).toBe("not-found");
    expect(mapWriteError({ code: "22P02" })).toBe("not-found");
  });

  it("maps permission failures to not-allowed", () => {
    expect(mapWriteError({ code: "42501" })).toBe("not-allowed");
  });

  it("maps the 02b stitch-guard trigger messages to their codes", () => {
    const guard = (message: string) => ({ code: "22023", message });
    expect(mapWriteError(guard("twice in a row"))).toBe("twice-in-row");
    expect(mapWriteError(guard("third stitch by the same hand"))).toBe("max-per-hand");
    expect(mapWriteError(guard("thread is knotted"))).toBe("knotted");
    expect(mapWriteError(guard("thread already has 8 stitches"))).toBe("knotted");
    expect(mapWriteError(guard("thread is hidden"))).toBe("not-allowed");
    expect(mapWriteError(guard("hand signature is locked in this thread"))).toBe(
      "not-allowed",
    );
    expect(mapWriteError({ code: "23514", message: "check violation" })).toBe(
      "not-allowed",
    );
  });

  it("maps anything unrecognised to unknown without leaking text", () => {
    const secret = "db exploded near user@example.test with stitch text";
    expect(mapWriteError(new Error(secret))).toBe("unknown");
    const mapped = asStitchedError(new Error(secret), "add-stitch");
    expect(mapped).toBeInstanceOf(StitchedError);
    expect(mapped.code).toBe("unknown");
    expect(mapped.message).toBe("unknown");
    expect(mapped.message).not.toContain("example.test");
  });

  it("asStitchedError maps known failures and keeps the code as the message", () => {
    const mapped = asStitchedError({ code: "P0002" }, "knot-thread");
    expect(mapped.code).toBe("not-found");
    expect(mapped.message).toBe("not-found");
    const spool = asStitchedError(new SpoolExhaustedError(), "add-stitch");
    expect(spool.code).toBe("no-words");
  });
});

describe("forbidden-character corpus", () => {
  it("rejects Cc controls and bidi overrides in stitch text as not-allowed", () => {
    expect(() => validatePublishText("hello\u0007world")).toThrowError(
      expect.objectContaining({ code: "not-allowed" }),
    );
    expect(() => validatePublishText("hello\u000bworld")).toThrowError(
      expect.objectContaining({ code: "not-allowed" }),
    );
    expect(() => validatePublishText("hello\u000fworld")).toThrowError(
      expect.objectContaining({ code: "not-allowed" }),
    );
    expect(() => validatePublishText("hello\u202eworld")).toThrowError(
      expect.objectContaining({ code: "not-allowed" }),
    );
    expect(() => validatePublishText("hello\u061cworld")).toThrowError(
      expect.objectContaining({ code: "not-allowed" }),
    );
  });

  it("allows tab and newline in stitch text", () => {
    expect(validatePublishText("one\ttwo\nthree").units).toBeGreaterThan(0);
  });

  it("refuses text with no letter or digit as no-words", () => {
    expect(() => validatePublishText("!!! ???")).toThrowError(
      expect.objectContaining({ code: "no-words" }),
    );
    expect(() => validatePublishText("")).toThrowError(
      expect.objectContaining({ code: "no-words" }),
    );
  });

  it("rejects a bidi-override title as not-allowed and an over-cap title as too-long", () => {
    expect(() => validateOpenTitle("bad\u202etitle")).toThrowError(
      expect.objectContaining({ code: "not-allowed" }),
    );
    expect(() => validateOpenTitle("one two three four five six seven")).toThrowError(
      expect.objectContaining({ code: "too-long" }),
    );
    // Char-mode title over the 04 grapheme cap (30).
    expect(() => validateOpenTitle("あ".repeat(31))).toThrowError(
      expect.objectContaining({ code: "too-long" }),
    );
  });

  it("accepts in-cap titles and maps empty to null", () => {
    expect(validateOpenTitle("one two three four five six")).toBe(
      "one two three four five six",
    );
    expect(validateOpenTitle("あ".repeat(30))).toBe("あ".repeat(30));
    expect(validateOpenTitle("  ")).toBeNull();
    expect(validateOpenTitle(null)).toBeNull();
  });
});

describe("countBucket delegation (plan 13 edges)", () => {
  it("passes 13's edges through unchanged for word and char units", () => {
    expect(countBucket(1)).toBe("1");
    expect(countBucket(2)).toBe("2-10");
    expect(countBucket(10)).toBe("2-10");
    expect(countBucket(11)).toBe("11-25");
    expect(countBucket(25)).toBe("11-25");
    expect(countBucket(26)).toBe("26-50");
    expect(countBucket(50)).toBe("26-50");
    // Char grapheme counts pass through the same edges (top bucket caps).
    expect(countBucket(120)).toBe("26-50");
  });
});

describe("localDateInTimezone (spool tz derivation)", () => {
  it("derives the writer-local date from the pre-truncation instant", () => {
    const instant = new Date("2026-06-09T15:30:00.000Z");
    expect(localDateInTimezone(instant, "UTC")).toBe("2026-06-09");
    expect(localDateInTimezone(instant, "Asia/Tokyo")).toBe("2026-06-10");
    expect(localDateInTimezone(instant, "America/New_York")).toBe("2026-06-09");
    expect(localDateInTimezone(instant, "Pacific/Kiritimati")).toBe("2026-06-10");
  });
});
