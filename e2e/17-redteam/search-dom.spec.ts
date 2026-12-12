// 17-redteam case 1 DOM arm + case 9 live transport (S26/S18, localhost
// origin REQUIRED): at 390px signed-out, an anonymous-match result row
// shows snippet words with no byline, hand, or pen name anywhere in
// the row subtree; typed words never enter the URL or history state.
// Live header checks ride along: /me no-store and poll POST 405.
// Run via scripts/run-redteam.sh; skips without env.
import { expect, test } from "@playwright/test";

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

test("case 1 DOM: anonymous row has snippet only — no byline/hand/pen subtree, URL and history stay clean", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/search");
  // The /search page input is a combobox named "search"; results are
  // listbox options. Querying the anonymous-only words surfaces the
  // anonymous match (14b pattern).
  const box = page.getByRole("combobox", { name: "search", exact: true });
  await box.click();
  await box.fill("anonymous reply");
  await expect(page.getByRole("option").first()).toBeVisible({ timeout: 30_000 });
  // Typed words never enter the URL or history state.
  expect(page.url()).not.toContain("anonymous");
  expect(new URL(page.url()).searchParams.get("q")).toBeNull();
  const historyHasQuery = await page.evaluate(() => {
    const haystacks = [String(window.location.href), JSON.stringify(window.history.state ?? "")];
    return haystacks.some((value) => value.includes("anonymous"));
  });
  expect(historyHasQuery).toBe(false);

  const row = page
    .getByRole("option")
    .filter({ hasText: "fixture anonymous reply here" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const rowText = (await row.innerText()).toLowerCase();
  expect(rowText).toContain("fixture anonymous");
  expect(rowText).not.toContain("fixture-one");
  expect(rowText).not.toContain("fixture-two");
  expect(rowText).not.toContain("by ");
  const rowHtml = await row.innerHTML();
  expect(rowHtml).not.toContain("data-hand");
  // Close clears the box (query never persists into the URL either).
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "search", exact: true })).toHaveValue("");
  expect(new URL(page.url()).searchParams.get("q")).toBeNull();
});

test("case 9 live: /me document is no-store for a signed-out reader and poll refuses POST", async ({ page, request }) => {
  const me = await page.goto("/me");
  const cache = me?.headers()["cache-control"] ?? "";
  expect(cache).toContain("no-store");
  expect(cache).not.toContain("public");
  const pollPost = await request.post(`${baseURL}/api/poll`, { data: {} });
  expect(pollPost.status()).toBe(405);
  const pollGet = await request.get(`${baseURL}/api/poll`);
  expect(pollGet.status()).toBe(401);
  expect(pollGet.headers()["cache-control"] ?? "").toContain("no-store");
  expect(pollGet.headers()["access-control-allow-origin"]).toBeUndefined();
});
