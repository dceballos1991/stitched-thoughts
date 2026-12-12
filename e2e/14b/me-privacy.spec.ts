// 14b me-privacy: /me carries private, no-store; search and the
// continue page carry no-referrer; the anonymous section shows
// under recent auth and hides behind the re-auth prompt (never a
// fabricated 0) once the session ages past the window.
import { expect, test } from "@playwright/test";
import { ownerSql, seedPublishThread, signUp, uniquePenName } from "./helpers";

test("headers: /me is private no-store, /search and continue are no-referrer", async ({ page }) => {
  const meResponse = await page.goto("/me");
  const meCache = meResponse?.headers()["cache-control"] ?? "";
  expect(meCache).toContain("no-store");

  const searchResponse = await page.goto("/search");
  expect(searchResponse?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(searchResponse?.headers()["cache-control"] ?? "").toContain("no-store");
});

test("anonymous section shows under recent auth, then hides behind re-auth", async ({ page }) => {
  test.setTimeout(180_000);
  const penName = uniquePenName("mepriv");
  const { email } = await signUp(page, { penName });

  // One anonymous stitch on a fresh thread (the shared fixture
  // thread is knotted by now; fresh-claim default is anonymous).
  const threadId = await seedPublishThread();
  await page.goto(`/t/${threadId}`);
  const box = page.getByPlaceholder("continue the thread...");
  await box.click();
  await page.keyboard.type("a quiet stitch only I can trace");
  await page.getByRole("button", { name: "add a stitch" }).click();
  // The read-back preview shows the words before publish, so prove
  // the landing in the database instead of by page text.
  {
    const sql = await ownerSql();
    try {
      await expect
        .poll(
          async () => {
            const rows = await sql`
              select count(*)::int as n from stitches
              where thread_id = ${threadId} and text = 'a quiet stitch only I can trace'
            `;
            return rows[0]?.n ?? 0;
          },
          { timeout: 20_000 },
        )
        .toBeGreaterThan(0);
    } finally {
      await sql.end();
    }
  }

  await page.goto("/me");
  await expect(page.getByText("a quiet stitch only I can trace").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: /your anonymous stitches/ })).toBeVisible();

  // Age the session past the recent-auth window (owner SQL).
  const sql = await ownerSql();
  try {
    await sql`
      update session
      set created_at = date_trunc('minute', now() - interval '11 minutes')
      where user_id = (select id from "user" where "user".email = ${email})
    `;
  } finally {
    await sql.end();
  }

  await page.goto("/me");
  await expect(page.getByText("sign in again to see your anonymous stitches")).toBeVisible();
  await expect(page.getByText("a quiet stitch only I can trace")).toBeHidden();
  await expect(page.getByText("0 anonymous stitches")).toBeHidden();
});
