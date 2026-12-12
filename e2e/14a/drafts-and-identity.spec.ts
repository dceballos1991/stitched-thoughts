import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Plan 14a browser flows against a real local Postgres + fake mailer
// (HTTP provider): drafts rest per account in IndexedDB, a blocked
// save toasts instead of vanishing, and a second account in the same
// browser context sees empty drafts and an empty bell (S17).
//
// Run with a server whose /api/health reports db:true, env:
//   DATABASE_MIGRATION_URL (owner, for claiming seeded profiles),
//   FAKE_MAIL_OUTBOX_FILE (the fake mailer's outbox path),
//   PLAYWRIGHT_BASE_URL=http://localhost:<port>
// Against a simulator server every test skips.

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3100";

test.beforeAll(async () => {
  test.skip(
    !process.env.DATABASE_MIGRATION_URL || !process.env.FAKE_MAIL_OUTBOX_FILE,
    "requires DATABASE_MIGRATION_URL + FAKE_MAIL_OUTBOX_FILE (local DB run)",
  );
  const health = await fetch(`${baseURL}/api/health`).catch(() => null);
  const body = (await health?.json().catch(() => null)) as { db?: boolean } | null;
  test.skip(body?.db !== true, "server is not in HTTP mode (no database configured)");
});

function outboxFile(): string {
  return process.env.FAKE_MAIL_OUTBOX_FILE as string;
}

async function readOutboxFor(email: string): Promise<string> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (existsSync(outboxFile())) {
      const lines = readFileSync(outboxFile(), "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "");
      for (const line of lines) {
        const mail = JSON.parse(line) as { to: string; url?: string };
        if (mail.to === email && mail.url) return mail.url;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`fake outbox never delivered to ${email}`);
}

async function indexedDbKeys(page: import("@playwright/test").Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("st-drafts");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("drafts", "readonly");
          const request = tx.objectStore("drafts").getAllKeys();
          request.onsuccess = () => {
            db.close();
            resolve(request.result.map(String));
          };
          request.onerror = () => reject(request.error);
        };
      }),
  );
}

async function signInFresh(
  page: import("@playwright/test").Page,
  email: string,
): Promise<void> {
  await page.goto("/sign-in");
  await page.getByLabel("email", { exact: true }).fill(email);
  await page.getByRole("button", { name: /send the link/ }).click();
  await expect(page.getByText(/check your email/)).toBeVisible();
  const url = await readOutboxFor(email);
  const continuePath = new URL(url).pathname + new URL(url).search;
  await page.goto(continuePath);
  await expect(
    page.getByRole("heading", { name: /continue to stitched thoughts/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: /continue/ }).click();
  await page.waitForURL((u) => u.pathname === "/");
}

/** Claim a pen name for the just-signed-in user via owner SQL. */
async function claimProfile(email: string, penName: string): Promise<string> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(process.env.DATABASE_MIGRATION_URL as string, { prepare: false });
  try {
    const users = (await sql`
      select id from "user" where email = ${email} limit 1`) as { id: string }[];
    const userId = users[0]?.id;
    if (!userId) throw new Error(`no user row for ${email}`);
    const skeleton = penName.toLowerCase().replace(/[^a-z0-9]/g, "");
    await sql`
      insert into writer_profiles (
        user_id, pen_name, pen_name_skeleton, timezone, terms_version,
        age_attested_at, read_languages
      ) values (
        ${userId}, ${penName}, ${skeleton}, 'UTC', 'v1',
        date_trunc('minute', now()), '{}'::text[]
      )
      on conflict (user_id) do update
        set pen_name = excluded.pen_name`;
    return userId;
  } finally {
    await sql.end();
  }
}

async function typeDraft(page: import("@playwright/test").Page, text: string): Promise<void> {
  await page.getByRole("button", { name: /start a thread/ }).first().click();
  const box = page.getByLabel("opening stitch");
  await expect(box).toBeVisible();
  await box.fill(text);
  // Draft autosave debounce (400ms) plus the IndexedDB write.
  await expect.poll(async () => (await indexedDbKeys(page)).length).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
}

test.use({ viewport: { width: 390, height: 844 } });

async function makeClaimedAccount(
  page: import("@playwright/test").Page,
  label: string,
): Promise<{ userId: string; penName: string }> {
  const stamp = Date.now();
  const email = `e2e14a-${label}-${stamp}@e2e.test`;
  const penName = `e2e${label}${stamp}`;
  await signInFresh(page, email);
  const userId = await claimProfile(email, penName);
  await page.reload();
  // The pen name renders in the header account button (its label
  // span is visually hidden at phone width, so assert attachment).
  await expect(page.getByText(penName).first()).toBeAttached({ timeout: 15_000 });
  return { userId, penName };
}

test("claimed draft survives reload under the account hash partition", async ({ page }) => {
  const { userId, penName } = await makeClaimedAccount(page, "draft");
  // HTTP mode: no simulator UI anywhere.
  await expect(page.locator("#simulator-panel")).toHaveCount(0);
  await typeDraft(page, "a claimed draft rests quietly");
  await page.reload();
  await page.getByRole("button", { name: /start a thread/ }).first().click();
  const box = page.getByLabel("opening stitch");
  await expect(box).toBeVisible();
  await expect(box).toHaveValue(/claimed draft rests quietly/);
  const hash = createHash("sha256").update(userId).digest("hex");
  const keys = await indexedDbKeys(page);
  expect(keys.some((key) => key.startsWith(`${hash}:`))).toBe(true);
  for (const key of keys) {
    expect(key).not.toContain(penName);
    expect(key).not.toContain(userId);
  }
});

test("storage-blocked save shows the quiet failure toast", async ({ page }) => {
  await makeClaimedAccount(page, "blocked");
  await page.getByRole("button", { name: /start a thread/ }).first().click();
  const box = page.getByLabel("opening stitch");
  await expect(box).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(window, "indexedDB", {
      configurable: true,
      value: {
        open() {
          throw new Error("storage blocked");
        },
      },
    });
  });
  await box.fill("words that cannot rest");
  await expect(
    page.getByRole("region", { name: "Notifications" }).getByText("your words could not be kept aside."),
  ).toBeVisible({
    timeout: 10_000,
  });
});

test("two accounts in one browser: drafts and bell stay partitioned", async ({ page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const emailA = `e2e14a-a-${stamp}@e2e.test`;
  const emailB = `e2e14a-b-${stamp}@e2e.test`;
  const penA = `e2ealpha${stamp}`;
  const penB = `e2ebeta${stamp}`;

  // Account A signs in, claims (seeded profile), rests a draft.
  await signInFresh(page, emailA);
  const userIdA = await claimProfile(emailA, penA);
  await page.reload();
  await expect(page.getByText(penA).first()).toBeAttached({ timeout: 15_000 });
  await typeDraft(page, "alpha words rest for a");
  const hashA = createHash("sha256").update(userIdA).digest("hex");
  let keys = await indexedDbKeys(page);
  expect(keys.some((key) => key.startsWith(`${hashA}:`))).toBe(true);
  for (const key of keys) {
    expect(key).not.toContain(penA);
    expect(key).not.toContain(userIdA);
  }

  // Sign out through the header menu.
  await page.getByRole("button", { name: new RegExp(penA) }).click();
  await page.getByRole("menuitem", { name: /sign out/ }).click();
  await page.waitForTimeout(1500);

  // Account B signs in on the same browser: no A drafts, no bell.
  await signInFresh(page, emailB);
  const userIdB = await claimProfile(emailB, penB);
  await page.reload();
  await expect(page.getByText(penB).first()).toBeAttached({ timeout: 15_000 });
  await page.getByRole("button", { name: /start a thread/ }).first().click();
  const box = page.getByLabel("opening stitch");
  await expect(box).toBeVisible();
  await expect(box).toHaveValue("");
  await page.keyboard.press("Escape");
  keys = await indexedDbKeys(page);
  const hashB = createHash("sha256").update(userIdB).digest("hex");
  expect(keys.some((key) => key.startsWith(`${hashA}:`))).toBe(false);
  expect(keys.some((key) => key.startsWith(`${hashB}:`))).toBe(false);
  await expect(page.getByText(/unread|1 new/)).toHaveCount(0);
});
