import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { countForText } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import {
  loadPublicShareProjectionUncached,
  type PublicShareProjection,
} from "./share";

// Plan seo-B integration scope (local Postgres via the plan 01
// harness): the share projection's visibility gates — hidden
// thread/opening and the current-minute bucket return null, a named
// opening carries its pen name, an anonymous opening never does, and
// the version moves when visible content changes. Seeds are written
// as the owner; the loader runs as app_runtime (harness
// DATABASE_URL). Skips without a database (unit runs).
const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return process.env.DATABASE_MIGRATION_URL?.trim() || runtimeUrl();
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

afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});

type StitchSeed = {
  signature: "named" | "anonymous";
  penName?: string | null;
  text: string;
  createdAt: string;
  hiddenAt?: string | null;
};

async function seedThread(opts: {
  title?: string | null;
  lang?: string;
  hiddenAt?: string | null;
  stitches: StitchSeed[];
}): Promise<{ threadId: string; stitchIds: string[] }> {
  const sql = owner().sql;
  const threadId = randomUUID();
  const openerHand = randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, ${"fragment"}, ${opts.title ?? null},
      ${opts.lang ?? "en"}, ${null}, ${openerHand})`;
  const stitchIds: string[] = [];
  let wordTotal = 0;
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") {
      wordTotal += counted.units;
    }
    const stitchId = randomUUID();
    stitchIds.push(stitchId);
    await sql`
      insert into stitches
        (id, thread_id, hand_id, seq, signature, display_pen_name,
         hand_mark_id, text, word_count, grapheme_count, count_unit,
         created_at, hidden_at)
      values (${stitchId}, ${threadId},
        ${index === 0 ? openerHand : randomUUID()}, ${index + 1},
        ${stitch.signature},
        ${stitch.signature === "named" ? (stitch.penName ?? null) : null},
        ${null}, ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${stitch.createdAt}, ${stitch.hiddenAt ?? null})`;
  }
  const lastAt = opts.stitches[opts.stitches.length - 1]?.createdAt ?? "2026-06-10T09:00:00.000Z";
  await sql`
    update threads set stitch_count = ${opts.stitches.length},
      word_count = ${wordTotal},
      last_stitch_at = ${lastAt},
      hidden_at = ${opts.hiddenAt ?? null},
      created_at = ${opts.stitches[0]?.createdAt ?? lastAt}
    where id = ${threadId}`;
  return { threadId, stitchIds };
}

/** A fixed clock safely after the June fixtures unless overridden. */
function depsAt(iso: string) {
  return { sql: runtime().sql, now: new Date(iso) };
}

describeDb("public share projection", () => {
  it("projects a named opening with pen name, day, and a stable version", async () => {
    const { threadId } = await seedThread({
      title: "warm milk",
      stitches: [
        {
          signature: "named",
          penName: "moth light",
          text: "marrow added to warm milk at midnight",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
        {
          signature: "anonymous",
          text: "and waited by the doorway a long time",
          createdAt: "2026-06-10T10:00:00.000Z",
        },
      ],
    });
    const deps = depsAt("2026-06-20T12:00:00.000Z");
    const first = await loadPublicShareProjectionUncached(threadId, deps);
    const second = await loadPublicShareProjectionUncached(threadId, deps);
    expect(first?.openingPenName).toBe("moth light");
    expect(first?.openingSignature).toBe("named");
    expect(first?.openingDay).toBe("2026-06-10");
    expect(first?.version).toBe(second?.version);
    expect(first?.version).toMatch(/^[0-9a-f]{32}$/);
    // Later stitch text never enters the projection.
    expect(JSON.stringify(first)).not.toContain("doorway");
  });

  it("never carries a pen name for an anonymous opening", async () => {
    const { threadId } = await seedThread({
      stitches: [
        {
          signature: "anonymous",
          text: "marrow added to warm milk at midnight",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const projection: PublicShareProjection | null =
      await loadPublicShareProjectionUncached(
        threadId,
        depsAt("2026-06-20T12:00:00.000Z"),
      );
    expect(projection?.openingSignature).toBe("anonymous");
    expect(projection?.openingPenName).toBeNull();
  });

  it("returns null for a hidden thread and for a hidden opening", async () => {
    const hiddenThread = await seedThread({
      hiddenAt: "2026-06-11T09:00:00.000Z",
      stitches: [
        {
          signature: "named",
          penName: "moth light",
          text: "marrow added to warm milk at midnight",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const hiddenOpening = await seedThread({
      stitches: [
        {
          signature: "anonymous",
          text: "marrow added to warm milk at midnight",
          createdAt: "2026-06-10T09:00:00.000Z",
          hiddenAt: "2026-06-11T09:00:00.000Z",
        },
      ],
    });
    const deps = depsAt("2026-06-20T12:00:00.000Z");
    expect(
      await loadPublicShareProjectionUncached(hiddenThread.threadId, deps),
    ).toBeNull();
    expect(
      await loadPublicShareProjectionUncached(hiddenOpening.threadId, deps),
    ).toBeNull();
  });

  it("withholds an opening inside the current minute bucket", async () => {
    const { threadId } = await seedThread({
      stitches: [
        {
          signature: "anonymous",
          text: "marrow added to warm milk at midnight",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    expect(
      await loadPublicShareProjectionUncached(
        threadId,
        depsAt("2026-06-10T09:00:30.000Z"),
      ),
    ).toBeNull();
    expect(
      await loadPublicShareProjectionUncached(
        threadId,
        depsAt("2026-06-10T09:01:00.000Z"),
      ),
    ).not.toBeNull();
  });

  it("returns null for a missing thread", async () => {
    expect(
      await loadPublicShareProjectionUncached(
        randomUUID(),
        depsAt("2026-06-20T12:00:00.000Z"),
      ),
    ).toBeNull();
  });

  it("moves the version when a stitch is added or hidden", async () => {
    const { threadId } = await seedThread({
      stitches: [
        {
          signature: "anonymous",
          text: "marrow added to warm milk at midnight",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const deps = depsAt("2026-06-20T12:00:00.000Z");
    const before = await loadPublicShareProjectionUncached(threadId, deps);
    const sql = owner().sql;
    const secondId = randomUUID();
    const secondCounted = countForText("and waited by the doorway");
    await sql`
      insert into stitches
        (id, thread_id, hand_id, seq, signature, display_pen_name,
         hand_mark_id, text, word_count, grapheme_count, count_unit,
         created_at, hidden_at)
      values (${secondId}, ${threadId}, ${randomUUID()}, 2, 'anonymous',
        null, null, 'and waited by the doorway',
        ${secondCounted.unit === "word" ? secondCounted.units : 0},
        ${secondCounted.graphemes}, ${secondCounted.unit},
        '2026-06-10T10:00:00.000Z', null)`;
    const afterAdd = await loadPublicShareProjectionUncached(threadId, deps);
    expect(afterAdd?.version).not.toBe(before?.version);
    await sql`update stitches set hidden_at = '2026-06-12T09:00:00.000Z' where id = ${secondId}`;
    const afterHide = await loadPublicShareProjectionUncached(threadId, deps);
    expect(afterHide?.version).toBe(before?.version);
    expect(afterHide?.version).not.toBe(afterAdd?.version);
  });
});
