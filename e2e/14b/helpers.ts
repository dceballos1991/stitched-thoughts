// Shared helpers for the 14b specs (and the 03/15 unfixes): the fake
// mailer outbox file the dev server appends to, the magic-link
// continue hop, and the HTTP dialog claim drive. Run against a
// manual dev server with FAKE_MAIL_OUTBOX_FILE set (see
// docs/backend/14b-ui-surfaces.md test plan).
import { existsSync, readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

export const OUTBOX_FILE =
  process.env.FAKE_MAIL_OUTBOX_FILE?.trim() || "/tmp/st14b-outbox.jsonl";

export function uniquePenName(prefix = "t14b"): string {
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 10000)}`;
  return `${prefix}${suffix}`.slice(0, 20);
}

let emailCounter = 0;

export function uniqueEmail(tag = "14b"): string {
  // Unique registrable domain per signup too: cohort-signup-domain
  // caps sends per domain (last two labels) per day, and suites
  // mint many users.
  emailCounter += 1;
  const rand = Math.floor(Math.random() * 100000);
  return `${tag}-${Date.now()}-${rand}@d${Date.now().toString(36)}-${rand}x${emailCounter}.com`;
}

type OutboxMagicLink = { kind: "magic-link"; to: string; url: string };

export function readOutbox(): OutboxMagicLink[] {
  if (!existsSync(OUTBOX_FILE)) {
    return [];
  }
  const lines = readFileSync(OUTBOX_FILE, "utf8").split("\n").filter((line) => line.trim() !== "");
  const out: OutboxMagicLink[] = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as OutboxMagicLink;
      if (parsed.kind === "magic-link") {
        out.push(parsed);
      }
    } catch {
      /* a partial last line while the server appends */
    }
  }
  return out;
}

export async function readMagicLink(email: string): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const messages = readOutbox().filter((message) => message.to === email);
    const latest = messages[messages.length - 1];
    if (latest !== undefined) {
      return latest.url;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`no magic link captured for ${email} in ${OUTBOX_FILE}`);
}

/** Open the header sign-in dialog (signed-out or unclaimed-session state). */
export async function openSignInDialog(page: Page): Promise<void> {
  await page.getByRole("button", { name: "sign in", exact: true }).click();
}

/**
 * Wait until the Turnstile widget has produced a token (its hidden
 * response input carries it), so the submit that follows verifies
 * instead of failing closed. No-ops quickly when no widget renders.
 */
export async function waitForTurnstileToken(page: Page): Promise<void> {
  await page
    .waitForFunction(
      () => {
        const input = document.querySelector<HTMLInputElement>(
          'input[name="cf-turnstile-response"]',
        );
        return input !== null && input.value.trim() !== "";
      },
      undefined,
      { timeout: 10_000 },
    )
    .catch(() => undefined);
}

/** Drive the dialog's email step; resolves once the sent state shows. */
export async function requestMagicLink(page: Page, email: string): Promise<void> {
  await page.getByLabel("email", { exact: true }).fill(email);
  await waitForTurnstileToken(page);
  await page.getByRole("button", { name: "send a sign-in link" }).click();
  await expect(page.getByText(/check your email/)).toBeVisible();
}

/** Follow a captured magic link through 03's continue page back to /. */
export async function continueWithMagicLink(page: Page, url: string): Promise<void> {
  const parsed = new URL(url);
  await page.goto(parsed.pathname + parsed.search);
  await page.getByRole("button", { name: /continue/ }).click();
  await page.waitForURL((current) => current.pathname === "/");
}

/** Drive the claim step (pen name + timezone default + 16+ and terms). */
export async function claimViaDialog(page: Page, penName: string): Promise<void> {
  // The dialog opens on the email step; the claim step is entered
  // explicitly ("i already have a link") — no auto-probe by design.
  const manual = page.getByRole("button", { name: "i already have a link" });
  if (await manual.isVisible().catch(() => false)) {
    await manual.click();
  } else {
    await page.getByRole("button", { name: "i have continued" }).click();
  }
  await page.getByLabel("pen name", { exact: true }).fill(penName);
  await page.getByRole("checkbox", { name: "I am 16 or older." }).check();
  await page.getByRole("checkbox", { name: "accept the terms" }).check();
  await waitForTurnstileToken(page);
  await page.getByRole("button", { name: "claim your pen name" }).click();
  await expect(page.getByText(`welcome, ${penName}.`)).toBeVisible();
}

/**
 * Full sign-up drive: header dialog -> email -> outbox link ->
 * continue -> claim. Ends claimed with the pen name on /me.
 */
/**
 * Unique source IP per signup: the cohort-signup-ip bucket allows
 * five signups per IP per day by design, and getClientIp trusts the
 * first x-forwarded-for hop — a throwaway-network address per run
 * keeps local suites collectible without touching server limits.
 * Random (not sequential) so parallel spec workers do not collide.
 */
export async function setFreshClientIp(page: Page): Promise<void> {
  const a = Math.floor(Math.random() * 256);
  const b = Math.floor(Math.random() * 256);
  await page.context().setExtraHTTPHeaders({
    "x-forwarded-for": `198.18.${a}.${b}`,
  });
}

/**
 * Full sign-up drive: header dialog -> email -> outbox link ->
 * continue -> claim. Ends claimed with the pen name on /me.
 * Retries with a fresh IP/email when a send is silently suppressed
 * (the endpoint answers 200 either way by design).
 */
export async function signUp(
  page: Page,
  options: { penName?: string; email?: string } = {},
): Promise<{ email: string; penName: string }> {
  const penName = options.penName ?? uniquePenName();
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const email = options.email ?? uniqueEmail();
    try {
      await setFreshClientIp(page);
      await page.goto("/");
      await openSignInDialog(page);
      await requestMagicLink(page, email);
      const url = await readMagicLink(email);
      await continueWithMagicLink(page, url);
      await openSignInDialog(page);
      await claimViaDialog(page, penName);
      return { email, penName };
    } catch (error) {
      lastError = error;
      if (options.email !== undefined && attempt === 0) {
        // A caller-fixed email keeps its bucket history; still retry
        // once with a fresh IP before giving up.
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("signUp failed");
}

/** Owner connection for fixture surgery (aging sessions, anon-only profiles). */
export async function ownerSql() {
  const { default: postgres } = await import("postgres");
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    "postgres://postgres@127.0.0.1:54015/stitched_thoughts_test";
  return postgres(url, { max: 1, prepare: false });
}

/**
 * A fresh open thread with a single opener stitch, for specs that
 * publish. The shared fixture thread knots after a few test
 * stitches (KNOT_MIN_STITCHES=3), and a knotted thread has no
 * composer — publish specs must not share one.
 */
export async function seedPublishThread(): Promise<string> {
  const { randomUUID } = await import("node:crypto");
  const threadId = randomUUID();
  const handId = randomUUID();
  const stitchId = randomUUID();
  const sql = await ownerSql();
  try {
    await sql`
      INSERT INTO restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx)
      VALUES (${threadId}, ${handId}, 'fixture-writer-1', 1, 0)`;
    // created_at columns are minute-aligned by check constraint.
    await sql`
      INSERT INTO threads (
        id, form, title, lang, seed_word, opener_hand_id, stitch_count,
        word_count, char_count, keep_count, bucket, rank_score, rank_band,
        rank_dirty, last_stitch_at, knotted_at, hidden_at, created_at)
      VALUES (${threadId}, 'story', ${`pub ${threadId.slice(0, 8)}`}, 'en', null,
        ${handId}, 1, 5, 24, 0, 'just-opened', 0, 0, true,
        date_trunc('minute', now()), null, null, date_trunc('minute', now()))`;
    await sql`
      INSERT INTO stitches (
        id, thread_id, hand_id, seq, signature, display_pen_name,
        hand_mark_id, text, word_count, grapheme_count, count_unit,
        created_at, hidden_at)
      VALUES (${stitchId}, ${threadId}, ${handId}, 1, 'named', 'fixture-one', null,
        'a place to add a stitch', 5, 24, 'word', date_trunc('minute', now()), null)`;
    await sql`
      INSERT INTO restricted.author_links (stitch_id, writer_id, client_mutation_id, created_at)
      VALUES (${stitchId}, 'fixture-writer-1', ${`fixture-pub-${stitchId}`}, date_trunc('minute', now()))`;
  } finally {
    await sql.end();
  }
  return threadId;
}
