import { describe, expect, it } from "vitest";
import type { StoredNotificationRow } from "./bell-payload";
import {
  DIGEST_MAX_LINES,
  translateDigestRows,
  type StitchVisibility,
} from "./digest";

// Plan 21 WP-E pins: the digest is text-free by construction (no
// lead, actor, label or colour survives translation, even when
// storage carries sentinels), moderation never mails, invited rows
// belong to WP-C's prompt, and hidden/blocked stitches produce no
// line — the bell's own suppression rules, re-validated here.

const BUCKET = new Date("2026-06-10T12:00:00.000Z");
const LEAD = "sentinel stitch lead words here now";
const ACTOR = "sentinel-actor-pen";
const LABEL = "sentinel thread title";

function row(overrides: Partial<StoredNotificationRow> = {}): StoredNotificationRow {
  return {
    id: "row-1",
    kind: "stitched",
    actor_pen_name: ACTOR,
    stitch_id: "stitch-1",
    thread_id: "thread-1",
    stitch_lead: LEAD,
    thread_label: LABEL,
    color_seq: 3,
    moderation_category: null,
    read_at: null,
    created_at: "2026-06-10T09:00:00.000Z",
    ...overrides,
  };
}

describe("translateDigestRows coalescing", () => {
  it("keeps only the newest move per thread as one moved line", () => {
    const lines = translateDigestRows(
      [
        row({ id: "a", stitch_id: "s-old", created_at: "2026-06-10T08:00:00.000Z" }),
        row({ id: "b", stitch_id: "s-new", created_at: "2026-06-10T10:00:00.000Z" }),
        row({ id: "c", stitch_id: "s-mid", created_at: "2026-06-10T09:00:00.000Z" }),
      ],
      { bucketStart: BUCKET },
    );
    expect(lines).toEqual([
      {
        kind: "moved",
        threadId: "thread-1",
        stitchId: "s-new",
        at: "2026-06-10T10:00:00.000Z",
      },
    ]);
  });

  it("caps at three lines, newest threads first", () => {
    const rows = ["t1", "t2", "t3", "t4"].map((threadId, index) =>
      row({
        id: `row-${threadId}`,
        thread_id: threadId,
        stitch_id: `stitch-${threadId}`,
        created_at: `2026-06-10T${String(8 + index).padStart(2, "0")}:00:00.000Z`,
      }),
    );
    const lines = translateDigestRows(rows, { bucketStart: BUCKET });
    expect(lines.map((l) => l.threadId)).toEqual(["t4", "t3", "t2"]);
    expect(lines).toHaveLength(DIGEST_MAX_LINES);
  });

  it("rides a knot once: knotted replaces moved for the thread", () => {
    const lines = translateDigestRows(
      [
        row({ id: "a", stitch_id: "s1", created_at: "2026-06-10T09:00:00.000Z" }),
        row({
          id: "b",
          kind: "knotted",
          stitch_id: "s2",
          actor_pen_name: null,
          stitch_lead: null,
          color_seq: null,
          created_at: "2026-06-10T10:00:00.000Z",
        }),
        row({
          id: "c",
          kind: "knotted",
          stitch_id: "s2",
          actor_pen_name: null,
          stitch_lead: null,
          color_seq: null,
          created_at: "2026-06-10T10:30:00.000Z",
        }),
      ],
      { bucketStart: BUCKET },
    );
    expect(lines).toEqual([
      {
        kind: "knotted",
        threadId: "thread-1",
        stitchId: "s2",
        at: "2026-06-10T10:30:00.000Z",
      },
    ]);
  });

  it("breaks same-minute ties deterministically by thread id", () => {
    const rows = [
      row({ id: "a", thread_id: "thread-b", stitch_id: "sb" }),
      row({ id: "b", thread_id: "thread-a", stitch_id: "sa" }),
    ];
    const lines = translateDigestRows(rows, { bucketStart: BUCKET });
    expect(lines.map((l) => l.threadId)).toEqual(["thread-a", "thread-b"]);
  });

  it("honours an explicit smaller limit and never exceeds the cap", () => {
    const rows = [
      row({ id: "a", thread_id: "t1", stitch_id: "s1" }),
      row({ id: "b", thread_id: "t2", stitch_id: "s2", created_at: "2026-06-10T10:00:00.000Z" }),
    ];
    expect(translateDigestRows(rows, { bucketStart: BUCKET, limit: 1 })).toHaveLength(1);
    expect(translateDigestRows(rows, { bucketStart: BUCKET, limit: 99 })).toHaveLength(2);
    expect(translateDigestRows(rows, { bucketStart: BUCKET, limit: 0 })).toEqual([]);
  });
});

describe("translateDigestRows exclusions (bell suppression parity)", () => {
  it("never mails moderation rows, even with sentinel content stored", () => {
    const lines = translateDigestRows(
      [
        row({
          kind: "moderation",
          stitch_lead: LEAD,
          actor_pen_name: ACTOR,
          moderation_category: "spam-repeat",
        }),
      ],
      { bucketStart: BUCKET },
    );
    expect(lines).toEqual([]);
  });

  it("excludes invited rows (they belong to WP-C's 48h prompt)", () => {
    const lines = translateDigestRows(
      [row({ kind: "invited", stitch_id: null, stitch_lead: null })],
      { bucketStart: BUCKET },
    );
    expect(lines).toEqual([]);
  });

  it("drops unknown kinds fail-closed", () => {
    const lines = translateDigestRows([row({ kind: "future-kind" })], {
      bucketStart: BUCKET,
    });
    expect(lines).toEqual([]);
  });

  it("produces no line for a hidden or missing stitch", () => {
    const visibility = new Map<string, StitchVisibility>([
      ["stitch-1", { hiddenOrMissing: true, blocked: false }],
    ]);
    expect(
      translateDigestRows([row()], { bucketStart: BUCKET, stitchVisibility: visibility }),
    ).toEqual([]);
  });

  it("produces no line for a blocked hand's stitch", () => {
    const visibility = new Map<string, StitchVisibility>([
      ["stitch-1", { hiddenOrMissing: false, blocked: true }],
    ]);
    expect(
      translateDigestRows([row()], { bucketStart: BUCKET, stitchVisibility: visibility }),
    ).toEqual([]);
  });

  it("drops a stitched row with no stitch to re-validate", () => {
    expect(
      translateDigestRows([row({ stitch_id: null })], { bucketStart: BUCKET }),
    ).toEqual([]);
  });

  it("drops read rows: already seen in the bell, never mailed", () => {
    expect(
      translateDigestRows([row({ read_at: "2026-06-10T11:00:00.000Z" })], {
        bucketStart: BUCKET,
      }),
    ).toEqual([]);
  });

  it("holds rows inside the current minute bucket (poll parity)", () => {
    expect(
      translateDigestRows([row({ created_at: "2026-06-10T12:00:00.000Z" })], {
        bucketStart: BUCKET,
      }),
    ).toEqual([]);
    expect(
      translateDigestRows([row({ created_at: "2026-06-10T11:59:00.000Z" })], {
        bucketStart: BUCKET,
      }),
    ).toHaveLength(1);
  });

  it("respects an exclusive since bound", () => {
    const since = "2026-06-10T09:00:00.000Z";
    expect(
      translateDigestRows([row()], { bucketStart: BUCKET, since }),
    ).toEqual([]);
    expect(
      translateDigestRows(
        [row({ created_at: "2026-06-10T09:01:00.000Z" })],
        { bucketStart: BUCKET, since },
      ),
    ).toHaveLength(1);
  });
});

describe("translateDigestRows text-free construction", () => {
  it("drops lead, actor, label and colour even when storage carries them", () => {
    const lines = translateDigestRows(
      [
        row(),
        row({
          id: "row-2",
          thread_id: "thread-2",
          stitch_id: "stitch-2",
          kind: "knotted",
        }),
      ],
      { bucketStart: BUCKET },
    );
    const everything = JSON.stringify(lines);
    expect(everything).not.toContain(LEAD);
    expect(everything).not.toContain(ACTOR);
    expect(everything).not.toContain(LABEL);
    expect(everything).not.toContain("sentinel");
    for (const line of lines) {
      expect(Object.keys(line).sort()).toEqual(["at", "kind", "stitchId", "threadId"]);
    }
  });

  it("returns no lines for empty input", () => {
    expect(translateDigestRows([], { bucketStart: BUCKET })).toEqual([]);
  });
});
