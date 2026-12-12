import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Plan 10 browser flow (local DB + fake mailer outbox, never Resend):
// a steward signs in by magic link, is promoted in the database,
// works the queue (tiers/buckets only, no reporter control), hides a
// stitch with a reason; the owner view exposes reporter identity;
// safety/privacy/terms render signed-out at phone width. The thread
// page itself is still sim-backed in this wave (14a swaps the
// provider), so the hidden state is asserted in the database and
// through the queue row disappearing — the body predicate is the
// reads suite's (06) surface.
//
// Run against a manual dev server (external-server mode):
// DATABASE_URL (app_runtime), DATABASE_MIGRATION_URL (owner, this
// spec's seeding), MODERATOR_DATABASE_URL (app_moderator LOGIN),
// BETTER_AUTH_URL=http://localhost:3100 (the localhost origin, not
// 127.0.0.1: Turbopack HMR rejects the 127 origin and client JS never
// hydrates — see plan 10 build-notes), BETTER_AUTH_SECRET,
// MAIL_TRANSPORT=fake, FAKE_MAIL_OUTBOX_FILE, EMAIL_HMAC_KEY,
// FEED_ORDER_SECRET set; TURNSTILE_SECRET_KEY unset.

function outboxFile(): string {
  const file = process.env.FAKE_MAIL_OUTBOX_FILE?.trim();
  if (!file) throw new Error("FAKE_MAIL_OUTBOX_FILE is required");
  return file;
}

function ownerUrl(): string {
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ?? process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_MIGRATION_URL is required");
  return url;
}

let ownerClient: ReturnType<typeof postgres> | null = null;
function owner() {
  ownerClient ??= postgres(ownerUrl(), { prepare: false, max: 1 });
  return ownerClient;
}

test.afterAll(async () => {
  await ownerClient?.end({ timeout: 2 }).catch(() => undefined);
});

async function readOutboxFor(email: string): Promise<string> {
  const file = outboxFile();
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (existsSync(file)) {
      const lines = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "");
      const entries = lines
        .map((line) => JSON.parse(line) as { to: string; url?: string })
        .filter((entry) => entry.to === email && entry.url);
      const last = entries[entries.length - 1];
      if (last?.url) return last.url;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`no magic link captured for ${email}`);
}

function uniqWord(): string {
  return randomUUID().replace(/-/g, "").slice(0, 8);
}

/** Promote the signed-in user: insert the writer profile the claim
 * dialog (14b) would create, with the given role. */
async function promote(email: string, role: "steward" | "owner"): Promise<string> {
  const sql = owner();
  const users = (await sql`
    select id from "user" where email = ${email}
  `) as unknown as { id: string }[];
  const userId = users[0]?.id;
  if (!userId) throw new Error("signed-in user not found");
  const penName = `E2E${uniqWord()}`;
  const skeleton = penName.toLowerCase().replace(/[^a-z]/g, "") + uniqWord();
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
       status, role, terms_version, age_attested_at)
    values (${userId}, ${penName}, ${skeleton}, ${["en"]}, 'UTC',
      'active', ${role}, 'v1', date_trunc('minute', now()))
    on conflict (user_id) do update set role = excluded.role`;
  return penName;
}

async function signIn(page: import("@playwright/test").Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("email", { exact: true }).fill(email);
  await page.getByRole("button", { name: /send the link/ }).click();
  await expect(page.getByText(/check your email/)).toBeVisible();
  const url = await readOutboxFor(email);
  const continuePath = new URL(url).pathname + new URL(url).search;
  await page.goto(continuePath);
  await page.getByRole("button", { name: /continue/ }).click();
  await page.waitForURL((u) => u.pathname === "/");
}

/** Seed an author + a two-stitch thread + one established report on
 * the second stitch. Returns the stitch id and its unique text. */
async function seedReportedStitch(): Promise<{ stitchId: string; text: string }> {
  const sql = owner();
  const stamp = (daysAgo: number) =>
    new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 16) + ":00.000Z";
  async function seedUser(ageDays: number): Promise<string> {
    const userId = `u-${randomUUID()}`;
    const penName = `Seed${uniqWord()}`;
    const skeleton = penName.toLowerCase() + uniqWord();
    await sql`
      insert into "user" (id, name, email, created_at, updated_at)
      values (${userId}, 'Seed', ${`${userId}@example.test`},
        ${stamp(ageDays)}::timestamptz, ${stamp(ageDays)}::timestamptz)`;
    await sql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
         status, role, terms_version, age_attested_at)
      values (${userId}, ${penName}, ${skeleton}, ${["en"]}, 'UTC',
        'active', 'writer', 'v1', ${stamp(ageDays)}::timestamptz)`;
    return userId;
  }
  const authorId = await seedUser(90);
  const reporterId = await seedUser(120);
  const token = uniqWord();
  const text = `reported stitch ${token} words`;
  const threadId = randomUUID();
  const hand1 = randomUUID();
  const hand2 = randomUUID();
  const stitch1 = randomUUID();
  const stitch2 = randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'fragment', ${`e2e thread ${token}`}, 'en', null, ${hand1})`;
  const inserts: [string, string, string, number, string][] = [
    [stitch1, hand1, "opening words here", 1, authorId],
    [stitch2, hand2, text, 2, authorId],
  ];
  for (const [stitchId, handId, body, seq, author] of inserts) {
    const words = body.split(/\s+/).length;
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at)
      values (${stitchId}, ${threadId}, ${handId},
        (select id from stitches where thread_id = ${threadId} and seq = ${seq - 1}),
        ${seq}, 'anonymous', null,
        null, ${body}, ${words}, ${[...body].length}, 'word',
        date_trunc('minute', now()))`;
    await sql`
      insert into restricted.author_links (stitch_id, writer_id)
      values (${stitchId}::uuid, ${author})
      on conflict do nothing`;
  }
  await sql`
    update threads set stitch_count = 8, word_count = 7,
      last_stitch_at = date_trunc('minute', now()),
      created_at = date_trunc('minute', now())
    where id = ${threadId}`;
  await sql`
    insert into reports (reporter_id, stitch_id, reason_code, note, status, created_at)
    values (${reporterId}, ${stitch2}, 'unspecified', null, 'open',
      date_trunc('minute', now()))`;
  return { stitchId: stitch2, text };
}

test.use({ viewport: { width: 390, height: 844 } });

test("steward queue shows tiers and buckets only, hides with a reason", async ({
  page,
}) => {
  const email = `steward-${Date.now()}@e2e390.test`;
  const { stitchId, text } = await seedReportedStitch();
  await signIn(page, email);
  await promote(email, "steward");

  const response = await page.goto("/admin/moderation");
  // Next 16 forces `Cache-Control: no-store` on this dynamic page
  // (stricter than the plan's `private, no-store` pair; see
  // build-notes). Assert the security property: never stored,
  // never public/max-age shared.
  expect(response?.headers()["cache-control"]).toContain("no-store");
  expect(response?.headers()["cache-control"]).not.toContain("public");
  expect(response?.headers()["cache-control"]).not.toContain("max-age");
  await expect(page.getByText(text)).toBeVisible();
  const queueRow = page.locator("li", { hasText: text });
  await expect(queueRow.getByText(/established/)).toBeVisible();
  await expect(queueRow.getByText(/31-365d/)).toBeVisible();
  await expect(
    page.getByText(/stewards cannot reveal writer ids/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /who reported/ }),
  ).toHaveCount(0);

  // Hide is disabled until a reason is typed.
  const row = page.locator("li", { hasText: text });
  await expect(row.getByRole("button", { name: /hide stitch/ })).toBeDisabled();
  await row.getByLabel("reason").click();
  await row.getByLabel("reason").pressSequentially("abuse in this stitch");
  await row.getByRole("button", { name: /hide stitch/ }).click();
  await expect(page.getByText(text)).toHaveCount(0);

  const rows = (await owner()`
    select hidden_at is not null as hidden from stitches where id = ${stitchId}
  `) as unknown as { hidden: boolean }[];
  expect(rows[0]?.hidden).toBe(true);
});

test("owner reporter view lists the reporter; steward view has no such control", async ({
  page,
}) => {
  const email = `owner-${Date.now()}@e2e390.test`;
  const { text } = await seedReportedStitch();
  await signIn(page, email);
  await promote(email, "owner");
  await page.goto("/admin/moderation");
  await expect(page.getByText(text)).toBeVisible();
  await page
    .locator("li", { hasText: text })
    .getByRole("button", { name: /who reported/ })
    .click();
  await expect(page.getByText(/Seed/)).toBeVisible();
});

test("safety, privacy, and terms render signed-out at 390 px", async ({
  page,
}) => {
  await page.goto("/safety");
  await expect(
    page.getByRole("heading", { name: /safety/ }),
  ).toBeVisible();
  await expect(page.getByText("writers here are 16 or older.")).toBeVisible();
  await expect(
    page.getByText(/blocking hides a hand in your reading/),
  ).toBeVisible();

  await page.goto("/privacy");
  await expect(
    page.getByRole("heading", { name: /privacy/ }),
  ).toBeVisible();
  await expect(page.getByText(/aws-us-east-1/)).toBeVisible();
  await expect(
    page.getByText("deleted when older than 30 days", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Cloudflare Turnstile/)).toBeVisible();

  await page.goto("/terms");
  await expect(page.getByRole("heading", { name: /terms/ })).toBeVisible();
  await expect(page.getByText("writers here are 16 or older.")).toBeVisible();
});

test("admin route signed-out is a quiet page with no-store", async ({
  page,
}) => {
  const response = await page.goto("/admin/moderation");
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await expect(
    page.getByText(/sign in with a steward or owner account/),
  ).toBeVisible();
});
