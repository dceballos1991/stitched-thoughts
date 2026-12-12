// Plan 19 schema acceptance (local Postgres via the plan 01
// harness): parent links by seq order (the pre-strand linear shape
// the baseline backfill produces), composite-FK rejection of
// cross-thread parents and knot ends, the self-parent CHECK, the
// strand_knots primary key, and the per-path insert guard. Publish
// verdicts live in the plan 05 suite; read projections in plan 06.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "../client";

const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function ownerUrl(): string {
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_MIGRATION_URL is required");
  return url;
}

let client: StitchedDbClient | null = null;
function db(): StitchedDbClient {
  client ??= createDbClient(ownerUrl());
  return client;
}

afterAll(async () => {
  await client?.sql.end({ timeout: 2 }).catch(() => undefined);
  client = null;
});

async function freshThread(): Promise<string> {
  const threadId = randomUUID();
  await db().sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'fragment', null, 'en', null, ${randomUUID()})`;
  return threadId;
}

async function insertStitch(args: {
  threadId: string;
  handId: string;
  seq: number;
  parentStitchId: string | null;
}): Promise<string> {
  const stitchId = randomUUID();
  await db().sql`
    insert into stitches
      (id, thread_id, hand_id, parent_stitch_id, seq, signature,
       display_pen_name, text, word_count, grapheme_count, count_unit,
       created_at)
    values (${stitchId}, ${args.threadId}, ${args.handId},
      ${args.parentStitchId}, ${args.seq}, 'anonymous', null,
      'some seeded stitch words', 3, 24, 'word',
      date_trunc('minute', now()))`;
  return stitchId;
}

describeDb("19 strands schema", () => {
  it("carries seq-order parents with a null opening (baseline backfill shape)", async () => {
    const sql = db().sql;
    const threadId = await freshThread();
    const h1 = randomUUID();
    const h2 = randomUUID();
    const s1 = await insertStitch({ threadId, handId: h1, seq: 1, parentStitchId: null });
    const s2 = await insertStitch({ threadId, handId: h2, seq: 2, parentStitchId: s1 });
    const s3 = await insertStitch({ threadId, handId: h1, seq: 3, parentStitchId: s2 });
    const rows = (await sql`
      select id, parent_stitch_id, seq from stitches
      where thread_id = ${threadId} order by seq`) as unknown as {
      id: string;
      parent_stitch_id: string | null;
      seq: number;
    }[];
    expect(rows).toEqual([
      { id: s1, parent_stitch_id: null, seq: 1 },
      { id: s2, parent_stitch_id: s1, seq: 2 },
      { id: s3, parent_stitch_id: s2, seq: 3 },
    ]);
  });

  it("rejects a parent from another thread (composite FK, guard first)", async () => {
    const home = await freshThread();
    const other = await freshThread();
    const foreign = await insertStitch({
      threadId: other,
      handId: randomUUID(),
      seq: 1,
      parentStitchId: null,
    });
    // The insert guard refuses a parent outside the thread (P0002)
    // before the composite FK (23503) would; either way the row is
    // unrepresentable.
    const codeOf = async (run: () => Promise<unknown>): Promise<string> => {
      try {
        await run();
        return "inserted";
      } catch (error) {
        return String((error as { code?: unknown })?.code ?? error);
      }
    };
    expect(
      await codeOf(() =>
        insertStitch({
          threadId: home,
          handId: randomUUID(),
          seq: 1,
          parentStitchId: foreign,
        }),
      ),
    ).toMatch(/^(23503|P0002)$/);
    expect(
      await codeOf(() =>
        insertStitch({
          threadId: home,
          handId: randomUUID(),
          seq: 1,
          parentStitchId: randomUUID(),
        }),
      ),
    ).toMatch(/^(23503|P0002)$/);
  });

  it("rejects self-parenting (guard refuses the not-yet-inserted parent)", async () => {
    const threadId = await freshThread();
    const stitchId = randomUUID();
    await expect(
      db().sql`
        insert into stitches
          (id, thread_id, hand_id, parent_stitch_id, seq, signature,
           display_pen_name, text, word_count, grapheme_count, count_unit,
           created_at)
        values (${stitchId}, ${threadId}, ${randomUUID()}, ${stitchId}, 1,
          'anonymous', null, 'self parented stitch words', 3, 24, 'word',
          date_trunc('minute', now()))`,
    ).rejects.toMatchObject({ code: "P0002" });
  });

  it("enforces the strand_knots primary key and end FK", async () => {
    const sql = db().sql;
    const threadId = await freshThread();
    const otherThread = await freshThread();
    const end = await insertStitch({
      threadId,
      handId: randomUUID(),
      seq: 1,
      parentStitchId: null,
    });
    const foreignEnd = await insertStitch({
      threadId: otherThread,
      handId: randomUUID(),
      seq: 1,
      parentStitchId: null,
    });
    await sql`
      insert into strand_knots (thread_id, end_stitch_id, knotted_at)
      values (${threadId}, ${end}, date_trunc('minute', now()))`;
    await expect(
      sql`
        insert into strand_knots (thread_id, end_stitch_id, knotted_at)
        values (${threadId}, ${end}, date_trunc('minute', now()))`,
    ).rejects.toMatchObject({ code: "23505" });
    await expect(
      sql`
        insert into strand_knots (thread_id, end_stitch_id, knotted_at)
        values (${threadId}, ${foreignEnd}, date_trunc('minute', now()))`,
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("guards the parent path: a ninth stitch on one path rejects, a sibling branch does not", async () => {
    const threadId = await freshThread();
    // Eight-stitch chain over four hands (two each, never twice in a
    // row along the path), then a ninth continuing the capped path.
    const hands = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const order = [0, 1, 2, 3, 0, 1, 2, 3];
    let parent: string | null = null;
    let lastId = "";
    for (const [index, handIndex] of order.entries()) {
      lastId = await insertStitch({
        threadId,
        handId: hands[handIndex] ?? "",
        seq: index + 1,
        parentStitchId: parent,
      });
      parent = lastId;
    }
    await expect(
      insertStitch({
        threadId,
        handId: randomUUID(),
        seq: 9,
        parentStitchId: lastId,
      }),
    ).rejects.toMatchObject({ code: "22023" });
    // A sibling off the trunk (path length 2) still inserts: caps are
    // per strand, never whole-thread.
    const trunk = (await db().sql`
      select id from stitches where thread_id = ${threadId} and seq = 2
      limit 1`) as unknown as { id: string }[];
    await insertStitch({
      threadId,
      handId: randomUUID(),
      seq: 9,
      parentStitchId: trunk[0]?.id ?? null,
    });
  });
});
