import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import {
  getIndexableTags,
  getSitemapThreads,
  getSitemapWriters,
  getTagKnottedCount,
  getTagPage,
  writerExistsNamed,
} from "./seo";

// SEO-A loader suite (local Postgres via the plan 01 harness): the
// sitemap inventory, the D-46 existence predicate and the /tag
// hub counts run under app_runtime against the real visibility
// rules — knotted visible threads in, open/hidden/opening-hidden
// out; named writers in, anonymous-only/deleted/nonexistent out;
// tag hubs count knotted visible threads only.
const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return process.env.DATABASE_MIGRATION_URL?.trim() || process.env.DATABASE_URL?.trim() || "";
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
  return { sql: runtime().sql, now: new Date("2026-06-12T00:00:00.000Z") };
}

afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});

const T0 = "2026-06-09T09:00:00.000Z";
const T1 = "2026-06-09T09:05:00.000Z";
const K1 = "2026-06-09T10:00:00.000Z";
const K2 = "2026-06-10T10:00:00.000Z";

function uniqueName(prefix: string): string {
  return `${prefix} ${randomUUID().slice(0, 8)}`;
}

async function seedWriter(penName: string, status = "active"): Promise<string> {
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
      ${status === "deleted" ? null : "UTC"}, ${status}, 'writer', 'v1',
      date_trunc('minute', now()), null)`;
  return userId;
}

type StitchSeed = {
  handId: string;
  text: string;
  signature?: "named" | "anonymous";
  penName?: string | null;
  hiddenAt?: string | null;
};

async function seedThread(opts: {
  title?: string | null;
  stitches: StitchSeed[];
  knottedAt?: string | null;
  hiddenAt?: string | null;
  tags?: string[];
}): Promise<string> {
  const sql = owner().sql;
  const threadId = randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'fragment', ${opts.title ?? null},
      'en', null, ${opts.stitches[0]?.handId ?? randomUUID()})`;
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    await sql`
      insert into stitches
        (id, thread_id, hand_id, seq, signature, display_pen_name,
         hand_mark_id, text, word_count, grapheme_count, count_unit,
         created_at, hidden_at)
      values (${randomUUID()}, ${threadId}, ${stitch.handId}, ${index + 1},
        ${stitch.signature ?? "named"},
        ${stitch.signature === "anonymous" ? null : (stitch.penName ?? null)},
        null, ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${T0}, ${stitch.hiddenAt ?? null})`;
  }
  await sql`
    update threads set stitch_count = ${opts.stitches.length},
      last_stitch_at = ${T1}, created_at = ${T0},
      knotted_at = ${opts.knottedAt ?? null},
      hidden_at = ${opts.hiddenAt ?? null}
    where id = ${threadId}`;
  for (const [position, tag] of (opts.tags ?? []).entries()) {
    await sql`insert into tags (name) values (${tag}) on conflict do nothing`;
    await sql`
      insert into thread_tags (thread_id, tag_id, position)
      values (${threadId}, ${tag}, ${position})
      on conflict do nothing`;
  }
  return threadId;
}

describeDb("seo loaders (app_runtime)", () => {
  it("sitemap threads: knotted visible in, open/hidden/opening-hidden out, knot day only", async () => {
    const pen = uniqueName("seoknotted");
    await seedWriter(pen);
    const hand = randomUUID();
    const knottedId = await seedThread({
      title: "a knotted one",
      knottedAt: K1,
      stitches: [{ handId: hand, text: "an opening that stayed.", penName: pen }],
    });
    const openId = await seedThread({
      title: "still open",
      stitches: [{ handId: hand, text: "an opening still moving.", penName: pen }],
    });
    const hiddenId = await seedThread({
      title: "hidden whole",
      knottedAt: K1,
      hiddenAt: T1,
      stitches: [{ handId: hand, text: "a hidden opening here.", penName: pen }],
    });
    const openingHiddenId = await seedThread({
      title: "opening hidden",
      knottedAt: K1,
      stitches: [
        { handId: hand, text: "a hidden first stitch.", penName: pen, hiddenAt: T1 },
      ],
    });

    const threads = await getSitemapThreads(deps());
    const byId = new Map(threads.map((t) => [t.id, t]));
    expect(byId.get(knottedId)?.knottedDay).toBe("2026-06-09");
    expect(byId.has(openId)).toBe(false);
    expect(byId.has(hiddenId)).toBe(false);
    expect(byId.has(openingHiddenId)).toBe(false);
    for (const thread of threads) {
      expect(thread.knottedDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("writerExistsNamed mirrors D-46 across every not-exists reason", async () => {
    const named = uniqueName("seonamed");
    await seedWriter(named);
    await seedThread({
      knottedAt: K1,
      stitches: [
        { handId: randomUUID(), text: "hello from a named hand.", penName: named },
      ],
    });
    expect(await writerExistsNamed(named, deps())).toBe(true);

    const anonOnly = uniqueName("seoanon");
    await seedWriter(anonOnly);
    await seedThread({
      knottedAt: K1,
      stitches: [
        {
          handId: randomUUID(),
          text: "hello from an anonymous hand.",
          signature: "anonymous",
        },
      ],
    });
    expect(await writerExistsNamed(anonOnly, deps())).toBe(false);
    expect(await writerExistsNamed(uniqueName("seoghost"), deps())).toBe(false);

    const deleted = uniqueName("seodeleted");
    await seedWriter(deleted, "deleted");
    await seedThread({
      knottedAt: K1,
      stitches: [
        { handId: randomUUID(), text: "hello from a deleted hand.", penName: deleted },
      ],
    });
    expect(await writerExistsNamed(deleted, deps())).toBe(false);

    const hiddenOnly = uniqueName("seohidden");
    await seedWriter(hiddenOnly);
    await seedThread({
      knottedAt: K1,
      hiddenAt: T1,
      stitches: [
        { handId: randomUUID(), text: "hello from a hidden thread.", penName: hiddenOnly },
      ],
    });
    expect(await writerExistsNamed(hiddenOnly, deps())).toBe(false);
  });

  it("sitemap writers: named-visible in, deleted and anonymous-only out", async () => {
    const pen = uniqueName("seowriter");
    await seedWriter(pen);
    await seedThread({
      knottedAt: K1,
      stitches: [{ handId: randomUUID(), text: "a named opening stands.", penName: pen }],
    });
    const writers = await getSitemapWriters(deps());
    expect(writers).toContain(pen);

    const deleted = uniqueName("seodelwriter");
    await seedWriter(deleted, "deleted");
    await seedThread({
      knottedAt: K1,
      stitches: [
        { handId: randomUUID(), text: "a deleted writer opening.", penName: deleted },
      ],
    });
    const after = await getSitemapWriters(deps());
    expect(after).not.toContain(deleted);
  });

  it("tag pages count knotted visible only and label by title or opening words", async () => {
    const tag = `tag${randomUUID().slice(0, 8)}`;
    const hand = randomUUID();
    const titled = await seedThread({
      title: "titled thread",
      knottedAt: K2,
      tags: [tag],
      stitches: [{ handId: hand, text: "opening words that never show.", signature: "anonymous" }],
    });
    const untitled = await seedThread({
      knottedAt: K1,
      tags: [tag],
      stitches: [
        {
          handId: hand,
          text: "one two three four five six seven",
          signature: "anonymous",
        },
      ],
    });
    await seedThread({
      knottedAt: K1,
      tags: [tag],
      stitches: [{ handId: hand, text: "third knotted opening.", signature: "anonymous" }],
    });
    // Open and opening-hidden carriers must not count.
    await seedThread({
      tags: [tag],
      stitches: [{ handId: hand, text: "an open carrier thread.", signature: "anonymous" }],
    });
    await seedThread({
      knottedAt: K1,
      tags: [tag],
      stitches: [
        { handId: hand, text: "a hidden opening carrier.", signature: "anonymous", hiddenAt: T1 },
      ],
    });

    const page = await getTagPage(tag, deps());
    expect(page.knottedCount).toBe(3);
    expect(await getTagKnottedCount(tag, deps())).toBe(3);
    expect(page.threads).toHaveLength(3);
    // Newest knotted first: K2 titled thread leads.
    expect(page.threads[0]?.id).toBe(titled);
    expect(page.threads[0]?.label).toBe("titled thread");
    expect(page.threads[0]?.knottedDay).toBe("2026-06-10");
    const untitledRow = page.threads.find((t) => t.id === untitled);
    expect(untitledRow?.label).toBe("one two three four five six...");
    expect(await getIndexableTags(deps())).toContain(tag);
  });

  it("a one-knotted tag is not indexable and a hidden-only tag counts zero", async () => {
    const hand = randomUUID();
    const single = `tag${randomUUID().slice(0, 8)}`;
    await seedThread({
      knottedAt: K1,
      tags: [single],
      stitches: [{ handId: hand, text: "only knotted carrier.", signature: "anonymous" }],
    });
    const page = await getTagPage(single, deps());
    expect(page.knottedCount).toBe(1);
    expect(await getIndexableTags(deps())).not.toContain(single);

    const hiddenOnly = `tag${randomUUID().slice(0, 8)}`;
    await seedThread({
      knottedAt: K1,
      tags: [hiddenOnly],
      stitches: [
        { handId: hand, text: "hidden opening only carrier.", signature: "anonymous", hiddenAt: T1 },
      ],
    });
    expect((await getTagPage(hiddenOnly, deps())).knottedCount).toBe(0);
  });
});
