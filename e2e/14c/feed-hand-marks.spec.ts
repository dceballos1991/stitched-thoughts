// Plan 14c / D-51: in HTTP mode a knotted feed card draws its
// colophon hand mark. The frozen FeedCard carries the mark id
// only; the card resolves the stroke body through the cached
// public lookup (primed by the HTTP client during the page
// fetch) and renders it exactly as the full thread page does.
// Run against a manual dev server + local Postgres (see the 14b
// recipe in docs/backend/build-notes.md): DATABASE_URL points at
// app_runtime, DATABASE_MIGRATION_URL at the owner role, and the
// base URL uses the localhost origin (127.0.0.1 leaves the client
// JS unhydrated against a manual dev server).
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { ownerSql } from "../14b/helpers";

function minuteIso(minutesAgo: number): string {
  return new Date(
    Math.floor(Date.now() / 60_000) * 60_000 - minutesAgo * 60_000,
  ).toISOString();
}

type SeededCard = {
  title: string;
  penName: string;
  userId: string;
  threadId: string;
  stitchIds: string[];
  markId: string;
};

async function seedMarkCard(): Promise<SeededCard> {
  const suffix = Date.now().toString(36);
  const penName = `mark14c${suffix}`.slice(0, 20);
  const userId = `u-14c-${suffix}`;
  const anonUserId = `u-14c-anon-${suffix}`;
  const markId = randomUUID();
  const threadId = randomUUID();
  const handA = randomUUID();
  const handB = randomUUID();
  const title = `mark card ${suffix}`;
  const stitches: {
    id: string;
    hand: string;
    seq: number;
    signature: string;
    pen: string | null;
    mark: string | null;
    text: string;
    at: string;
    author: string;
  }[] = [
    { id: randomUUID(), hand: handA, seq: 1, signature: "named", pen: penName, mark: markId, text: "opening signed words here", at: minuteIso(30), author: userId },
    { id: randomUUID(), hand: handB, seq: 2, signature: "anonymous", pen: null, mark: null, text: "a quiet reply sits here", at: minuteIso(20), author: anonUserId },
    { id: randomUUID(), hand: handA, seq: 3, signature: "named", pen: penName, mark: markId, text: "signed again in ink", at: minuteIso(12), author: userId },
  ];
  const sql = await ownerSql();
  try {
    await sql`
      INSERT INTO "user" (id, email, email_verified, name, created_at, updated_at)
      VALUES (${userId}, ${`${penName}@example.com`}, true, ${penName},
        ${minuteIso(60)}, ${minuteIso(60)})
      ON CONFLICT (id) DO NOTHING`;
    await sql`
      INSERT INTO hand_marks
        (id, user_id, version, width, height, strokes, deleted_at, created_at, updated_at)
      VALUES (${markId}, ${userId}, 1, 100, 40,
        ${sql.json([[10, 10, 90, 10, 90, 30, 10, 30]])}::jsonb,
        null, ${minuteIso(30)}, ${minuteIso(30)})`;
    await sql`
      INSERT INTO writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
         terms_version, age_attested_at, current_hand_mark_id)
      VALUES (${userId}, ${penName}, ${penName}, ${["en"]}, 'UTC', 'v1',
        ${minuteIso(60)}, ${markId})
      ON CONFLICT (user_id) DO NOTHING`;
    await sql`
      INSERT INTO restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx)
      VALUES (${threadId}, ${handA}, ${userId}, 1, 0),
             (${threadId}, ${handB}, ${anonUserId}, 2, 1)`;
    await sql`
      INSERT INTO threads
        (id, form, title, lang, seed_word, opener_hand_id, stitch_count,
         word_count, char_count, keep_count, bucket, rank_score, rank_band,
         rank_dirty, last_stitch_at, knotted_at, hidden_at, created_at)
      VALUES (${threadId}, 'story', ${title}, 'en', null, ${handA}, 3,
        13, 0, 0, 'just-opened', 0, 0, true,
        ${minuteIso(12)}, null, null, ${minuteIso(30)})`;
    for (const stitch of stitches) {
      const words = stitch.text.split(" ").length;
      await sql`
        INSERT INTO stitches
          (id, thread_id, hand_id, seq, signature, display_pen_name,
           hand_mark_id, text, word_count, grapheme_count, count_unit,
           created_at, hidden_at)
        VALUES (${stitch.id}, ${threadId}, ${stitch.hand}, ${stitch.seq},
          ${stitch.signature}, ${stitch.pen}, ${stitch.mark}, ${stitch.text},
          ${words}, ${stitch.text.length}, 'word', ${stitch.at}, null)`;
      await sql`
        INSERT INTO restricted.author_links
          (stitch_id, writer_id, client_mutation_id, created_at)
        VALUES (${stitch.id}, ${stitch.author},
          ${`14c-${stitch.id}`}, ${stitch.at})`;
    }
    // Knot only after the stitches exist (insert guard).
    await sql`
      UPDATE threads SET knotted_at = ${minuteIso(10)} WHERE id = ${threadId}`;
  } finally {
    await sql.end();
  }
  return {
    title,
    penName,
    userId,
    threadId,
    stitchIds: stitches.map((stitch) => stitch.id),
    markId,
  };
}

/** Remove the seeded card so shared-DB suites (e.g. 14b's knotted
 * empty-state test) see the database they expect. */
async function cleanupSeeded(seeded: SeededCard): Promise<void> {
  const sql = await ownerSql();
  try {
    await sql`DELETE FROM restricted.author_links WHERE stitch_id = ANY(${seeded.stitchIds})`;
    await sql`DELETE FROM stitches WHERE id = ANY(${seeded.stitchIds})`;
    await sql`DELETE FROM restricted.hand_links WHERE thread_id = ${seeded.threadId}`;
    await sql`DELETE FROM threads WHERE id = ${seeded.threadId}`;
    await sql`DELETE FROM writer_profiles WHERE user_id = ${seeded.userId}`;
    await sql`DELETE FROM hand_marks WHERE id = ${seeded.markId}`;
    await sql`DELETE FROM "user" WHERE id = ${seeded.userId}`;
  } finally {
    await sql.end();
  }
}

test("knotted feed card draws its colophon hand mark in HTTP mode", async ({ page }) => {
  const seeded = await seedMarkCard();
  try {
    await page.goto("/");
    await page.getByRole("tab", { name: "knotted" }).click();

    const card = page.locator('[data-testid="thread-card"]', {
      hasText: seeded.title,
    });
    await expect(card.getByRole("heading", { name: seeded.title })).toBeVisible();
    // The mark draws in the colophon, with the reader's full thread
    // page rendering (HandMarkView at colophon size).
    const mark = card.getByRole("img", { name: `${seeded.penName}'s hand mark` });
    await expect(mark).toBeVisible();
    expect(mark).toHaveClass(/w-18/);

    // The lookup payload carries no writer id, so none reaches the page.
    expect(await page.content()).not.toContain(seeded.userId);
  } finally {
    await cleanupSeeded(seeded);
  }
});
