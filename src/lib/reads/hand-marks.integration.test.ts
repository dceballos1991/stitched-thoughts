import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { clearHandMarkForWriter } from "@/lib/handmarks/service";
import {
  loadPublicHandMarksUncached,
  normalizeHandMarkIds,
} from "./hand-marks";
import { invalidateHandMarks } from "./invalidate";

// Plan 14c / D-51 integration suite (local Postgres via the plan 01
// harness): the public hand-mark lookup serves pinned, live marks
// only — deleted, hidden, unpinned, and unknown ids resolve to
// nothing — and its payload never carries a writer id. The cached
// wrapper's tag behaviour is unit-tested in invalidate.test.ts;
// here the uncached loader runs as app_runtime under the 02b
// grants, and the plan 11 clear core proves the mark-id list its
// post-commit invalidation consumes.
const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return (
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ""
  );
}

let runtimeClient: StitchedDbClient | null = null;
let ownerClient: StitchedDbClient | null = null;
function runtime(): StitchedDbClient {
  runtimeClient ??= createDbClient(runtimeUrl());
  return runtimeClient;
}
function owner(): StitchedDbClient {
  ownerClient ??= createDbClient(ownerUrl());
  return ownerClient;
}
function deps() {
  return { sql: runtime().sql };
}

afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});

const T0 = "2026-06-09T09:00:00.000Z";
const T1 = "2026-06-09T09:01:00.000Z";
const T2 = "2026-06-09T09:02:00.000Z";

async function seedWriter(penName: string): Promise<string> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${`w-${randomUUID()}@example.test`})`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
       status, role, terms_version, age_attested_at, current_hand_mark_id)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)}, ${["en"]},
      'UTC', 'active', 'writer', 'v1', date_trunc('minute', now()), null)`;
  return userId;
}

type MarkOpts = {
  deleted?: boolean;
  strokesNull?: boolean;
  current?: boolean;
};

async function seedMark(userId: string, opts: MarkOpts = {}): Promise<string> {
  const sql = owner().sql;
  const id = randomUUID();
  await sql`
    insert into hand_marks (id, user_id, version, width, height, strokes, deleted_at, created_at, updated_at)
    values (${id}, ${userId},
      (select coalesce(max(version), 0) + 1 from hand_marks where user_id = ${userId}),
      100, 40,
      ${opts.strokesNull ? null : JSON.stringify([[10, 10, 90, 10, 90, 30, 10, 30]])}::jsonb,
      ${opts.deleted ? T1 : null}, ${T0}, ${T0})`;
  if (opts.current) {
    await sql`
      update writer_profiles set current_hand_mark_id = ${id}
      where user_id = ${userId}`;
  }
  return id;
}

type StitchSeed = {
  handId: string;
  text: string;
  createdAt: string;
  signature?: "named" | "anonymous";
  penName?: string | null;
  handMarkId?: string | null;
  hiddenAt?: string | null;
};

async function seedThread(opts: {
  stitches: StitchSeed[];
  hiddenAt?: string | null;
}): Promise<string> {
  const sql = owner().sql;
  const threadId = randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'story', ${`mark lookup ${threadId.slice(0, 8)}`},
      'en', null, ${opts.stitches[0]?.handId ?? randomUUID()})`;
  let lastAt = T0;
  let prevStitchId: string | null = null;
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    if (stitch.createdAt > lastAt) lastAt = stitch.createdAt;
    const stitchId = randomUUID();
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at, hidden_at)
      values (${stitchId}, ${threadId}, ${stitch.handId}, ${prevStitchId}, ${index + 1},
        ${stitch.signature ?? "named"},
        ${stitch.signature === "anonymous" ? null : (stitch.penName ?? null)},
        ${stitch.signature === "anonymous" ? null : (stitch.handMarkId ?? null)},
        ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${stitch.createdAt}, ${stitch.hiddenAt ?? null})`;
    prevStitchId = stitchId;
  }
  // Seeded threads are knotted so they stay out of the shared DB's
  // open-feed candidate set (the plan 06 golden-parity suite asserts
  // page-1 order over every candidate); the D-51 predicate itself
  // does not care about knotting.
  await sql`
    update threads set stitch_count = ${opts.stitches.length},
      last_stitch_at = ${lastAt}, created_at = ${T0},
      knotted_at = ${T2},
      hidden_at = ${opts.hiddenAt ?? null}
    where id = ${threadId}`;
  return threadId;
}

function collectKeys(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const entry of value) collectKeys(entry, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      out.add(key);
      collectKeys(entry, out);
    }
  }
  return out;
}

describeDb("public hand-mark lookup (D-51)", () => {
  it("resolves a pinned live mark with the exact HandMark shape and no writer id", async () => {
    const penName = `markwriter ${randomUUID().slice(0, 8)}`;
    const userId = await seedWriter(penName);
    const markId = await seedMark(userId);
    await seedThread({
      stitches: [
        { handId: randomUUID(), text: "signed in ink here", createdAt: T0, penName, handMarkId: markId },
      ],
    });
    const marks = await loadPublicHandMarksUncached([markId], deps());
    expect(marks).toHaveLength(1);
    expect(Object.keys(marks[0] ?? {}).sort()).toEqual([
      "createdAt",
      "height",
      "id",
      "strokes",
      "width",
    ]);
    expect(marks[0]).toMatchObject({
      id: markId,
      width: 100,
      height: 40,
      strokes: [[10, 10, 90, 10, 90, 30, 10, 30]],
    });
    expect(marks[0]?.createdAt).toBe("2026-06-09T09:00:00.000Z");
    const keys = collectKeys(marks);
    for (const forbidden of ["userId", "user_id", "writerId", "writer_id", "ownerUserId", "penName", "version"]) {
      expect(keys.has(forbidden), `forbidden ${forbidden}`).toBe(false);
    }
    expect(JSON.stringify(marks)).not.toContain(userId);
  });

  it("preserves requested order and dedupes repeats", async () => {
    const penName = `markwriter ${randomUUID().slice(0, 8)}`;
    const userId = await seedWriter(penName);
    const a = await seedMark(userId);
    const b = await seedMark(userId);
    await seedThread({
      stitches: [
        { handId: randomUUID(), text: "first pin lands", createdAt: T0, penName, handMarkId: a },
        { handId: randomUUID(), text: "second pin lands", createdAt: T1, penName, handMarkId: b },
      ],
    });
    const marks = await loadPublicHandMarksUncached([b, a, b], deps());
    expect(marks.map((mark) => mark.id)).toEqual([b, a]);
  });

  it("excludes deleted, strokes-nulled, and unpinned marks", async () => {
    const penName = `markwriter ${randomUUID().slice(0, 8)}`;
    const userId = await seedWriter(penName);
    const deleted = await seedMark(userId, { deleted: true });
    const nulled = await seedMark(userId, { strokesNull: true });
    const unpinned = await seedMark(userId, { current: true });
    await seedThread({
      stitches: [
        { handId: randomUUID(), text: "deleted pin sits", createdAt: T0, penName, handMarkId: deleted },
        { handId: randomUUID(), text: "nulled pin sits", createdAt: T1, penName, handMarkId: nulled },
      ],
    });
    await expect(
      loadPublicHandMarksUncached([deleted, nulled, unpinned], deps()),
    ).resolves.toEqual([]);
  });

  it("excludes a mark pinned only by a hidden stitch", async () => {
    const penName = `markwriter ${randomUUID().slice(0, 8)}`;
    const userId = await seedWriter(penName);
    const markId = await seedMark(userId);
    await seedThread({
      stitches: [
        { handId: randomUUID(), text: "open quietly here", createdAt: T0, penName },
        { handId: randomUUID(), text: "hidden signed reply", createdAt: T1, penName, handMarkId: markId, hiddenAt: T2 },
      ],
    });
    await expect(
      loadPublicHandMarksUncached([markId], deps()),
    ).resolves.toEqual([]);
  });

  it("excludes marks pinned only in hidden-thread and opening-hidden threads", async () => {
    const penName = `markwriter ${randomUUID().slice(0, 8)}`;
    const userId = await seedWriter(penName);
    const inHiddenThread = await seedMark(userId);
    const inOpeningHidden = await seedMark(userId);
    await seedThread({
      hiddenAt: T2,
      stitches: [
        { handId: randomUUID(), text: "signed in hidden", createdAt: T0, penName, handMarkId: inHiddenThread },
      ],
    });
    await seedThread({
      stitches: [
        { handId: randomUUID(), text: "hidden opening line", createdAt: T0, penName, handMarkId: inOpeningHidden, hiddenAt: T1 },
      ],
    });
    await expect(
      loadPublicHandMarksUncached([inHiddenThread, inOpeningHidden], deps()),
    ).resolves.toEqual([]);
  });

  it("ignores unknown and malformed ids without throwing", async () => {
    const penName = `markwriter ${randomUUID().slice(0, 8)}`;
    const userId = await seedWriter(penName);
    const markId = await seedMark(userId);
    await seedThread({
      stitches: [
        { handId: randomUUID(), text: "signed and public", createdAt: T0, penName, handMarkId: markId },
      ],
    });
    const marks = await loadPublicHandMarksUncached(
      ["not-a-uuid", "", randomUUID(), markId],
      deps(),
    );
    expect(marks.map((mark) => mark.id)).toEqual([markId]);
    expect(normalizeHandMarkIds(["nope"])).toEqual([]);
  });

  it("writer clear returns every version id for D-51 invalidation and unpublishes the marks", async () => {
    const penName = `markwriter ${randomUUID().slice(0, 8)}`;
    const userId = await seedWriter(penName);
    const v1 = await seedMark(userId);
    const v2 = await seedMark(userId, { current: true });
    const threadId = await seedThread({
      stitches: [
        { handId: randomUUID(), text: "first version pin", createdAt: T0, penName, handMarkId: v1 },
        { handId: randomUUID(), text: "second version pin", createdAt: T1, penName, handMarkId: v2 },
      ],
    });
    const before = await loadPublicHandMarksUncached([v1, v2], deps());
    expect(before.map((mark) => mark.id).sort()).toEqual([v1, v2].sort());

    const result = await owner().sql.begin(async (tx) =>
      clearHandMarkForWriter(tx, { userId }),
    );
    expect(result.markIds.sort()).toEqual([v1, v2].sort());
    expect(result.affectedThreadIds).toContain(threadId);
    expect(result.clearedMarkId).toBe(v2);

    await expect(
      loadPublicHandMarksUncached([v1, v2], deps()),
    ).resolves.toEqual([]);
    // The cached wrapper's invalidation entry point is safe to call
    // post-commit from the action layer (no Next scope in harness).
    expect(() => invalidateHandMarks(result.markIds)).not.toThrow();
  });
});
