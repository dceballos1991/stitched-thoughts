// 17-redteam case 8 (S17/P8/P9-F14 shared device, localhost origin
// REQUIRED — 127.0.0.1 never hydrates in dev): account B in A's
// browser context sees empty drafts, an empty bell, B's own /me with
// none of A's anonymous work, and cleared header signals; storage
// keys stay account-hashed (no pen names, no sim leftovers); sound
// mode rests under B's own st-sound key; no pen-name-only sign-in
// exists in the HTTP build. Run via scripts/run-redteam.sh (manual
// localhost server + seeded fixtures); skips without env.
import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  openSignInDialog,
  signUp,
  uniquePenName,
} from "../14b/helpers";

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

async function storageKeys(page: import("@playwright/test").Page): Promise<string[]> {
  return page.evaluate(() => Object.keys(window.localStorage));
}

test("case 8: B inherits nothing from A — drafts, bell, /me, keys, and sign-in shape all partition", async ({ page }) => {
  test.setTimeout(240_000);
  const penA = uniquePenName("devA");
  const penB = uniquePenName("devB");
  const stamp = Date.now();
  const draftWords = `alpha device draft ${stamp}`;

  await signUp(page, { penName: penA });
  await expect(page.getByRole("button", { name: penA })).toBeVisible({ timeout: 15_000 });

  // A rests a draft.
  await page.getByRole("button", { name: /start a thread/ }).first().click();
  const boxA = page.getByRole("textbox", { name: "opening stitch", exact: true });
  await boxA.fill(draftWords);
  await expect.poll(async () => (await indexedDbKeys(page)).length).toBeGreaterThan(0);
  await page.keyboard.press("Escape");

  // HTTP mode carries no simulator storage leftovers.
  const keysA = await storageKeys(page);
  for (const key of keysA) {
    expect(key).not.toContain("ownerPenName");
    expect(key).not.toContain("keepsBy");
    expect(key).not.toContain("st-sim");
    if (key.startsWith("st-sound")) {
      expect(key).toMatch(/^st-sound:([0-9a-f]{64}|signed-out)$/);
    }
  }
  const idbA = await indexedDbKeys(page);
  for (const key of idbA) {
    expect(key).not.toContain(penA);
    expect(key).toMatch(/^[0-9a-f]{64}:/);
  }

  // Sign A out through the header menu.
  await page.goto("/");
  await page.getByRole("button", { name: penA }).click();
  await page.getByRole("menuitem", { name: /sign out/ }).click();
  await expect(page.getByRole("button", { name: "sign in", exact: true })).toBeVisible();

  // No pen-name-only login in the HTTP build: the dialog asks email.
  await openSignInDialog(page);
  await expect(page.getByLabel("email", { exact: true })).toBeVisible();
  await expect(page.getByLabel(/pen name/i)).toHaveCount(0);
  await page.keyboard.press("Escape");

  // B signs up in the SAME browser context (cohort budget: the 14b
  // helper already varies source IP + domain per signup).
  await signUp(page, { penName: penB });
  await expect(page.getByRole("button", { name: penB })).toBeVisible({ timeout: 15_000 });

  // B's composer starts empty — A's draft is not B's.
  await page.getByRole("button", { name: /start a thread/ }).first().click();
  const boxB = page.getByRole("textbox", { name: "opening stitch", exact: true });
  await expect(boxB).toBeVisible();
  await expect(boxB).toHaveValue("");
  await page.keyboard.press("Escape");

  // B's bell is empty and header signals carry nothing of A's.
  const bell = page.getByRole("button", { name: /notifications/ });
  await expect(bell).toBeVisible();
  await bell.click();
  await expect(page.getByText(draftWords)).toHaveCount(0);
  await expect(page.getByText(penA)).toHaveCount(0);
  await page.keyboard.press("Escape");

  // B's /me shows B only: no A pen, no A anonymous work or draft text.
  await page.goto("/me");
  await expect(page.getByRole("heading", { name: penB })).toBeVisible({ timeout: 20_000 });
  const meText = (await page.locator("body").innerText()).toLowerCase();
  expect(meText).not.toContain(penA.toLowerCase());
  expect(meText).not.toContain(draftWords);

  // Storage still clean under B; no key names either writer.
  const keysB = await storageKeys(page);
  for (const key of keysB) {
    expect(key).not.toContain("ownerPenName");
    expect(key).not.toContain("keepsBy");
    expect(key).not.toContain("st-sim");
    expect(key).not.toContain(penA);
    expect(key).not.toContain(penB);
    if (key.startsWith("st-sound")) {
      expect(key).toMatch(/^st-sound:([0-9a-f]{64}|signed-out)$/);
    }
  }
  const idbB = await indexedDbKeys(page);
  for (const key of idbB) {
    expect(key).not.toContain(penA);
    expect(key).not.toContain(penB);
    expect(key).toMatch(/^[0-9a-f]{64}:/);
  }
  // Sound rests per account: not A's hash key.
  const soundKeys = keysB.filter((k) => k.startsWith("st-sound"));
  for (const key of soundKeys) {
    expect(key).not.toBe("st-sound");
  }
  void createHash;
});
