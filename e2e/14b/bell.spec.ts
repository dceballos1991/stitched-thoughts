// 14b bell: a named stitch by B lands a stitched notice for A whose
// quote is B's own stitch; a moderation notice renders with no
// quote and no actor name.
import { expect, test } from "@playwright/test";
import { ownerSql, signUp, uniquePenName } from "./helpers";

test("A sees B's named stitch quoted in the bell", async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  try {
    const pageA = await contextA.newPage();
    const penA = uniquePenName("bellA");
    await signUp(pageA, { penName: penA });

    // A opens a thread.
    await pageA.goto("/");
    await pageA.getByRole("button", { name: "start a thread" }).click();
    const openerBox = pageA.getByPlaceholder("begin the thread...");
    await openerBox.click();
    await pageA.keyboard.type("bell opening words from A");
    await pageA.getByRole("button", { name: "open thread" }).click();
    await pageA.waitForURL(/\/t\//);
    const threadUrl = pageA.url();

    // B signs in and adds a named stitch.
    const pageB = await contextB.newPage();
    const penB = uniquePenName("bellB");
    await signUp(pageB, { penName: penB });
    await pageB.goto(threadUrl);
    await pageB.locator("main").getByText(penB, { exact: true }).click();
    const boxB = pageB.getByPlaceholder("continue the thread...");
    await boxB.click();
    await pageB.keyboard.type("B continues the bell thread");
    await pageB.getByRole("button", { name: "add a stitch" }).click();
    // Landed publish clears the box or swaps it for you-wrote-last.
    await expect
      .poll(
        async () => (await boxB.count()) === 0 || (await boxB.inputValue()) === "",
        { timeout: 20_000 },
      )
      .toBe(true);
    await expect(pageB.getByText("B continues the bell thread")).toBeVisible();

    // A reloads: the bell carries the unread count and B's quote.
    // Poll buckets hide the current minute, so the notice lands on
    // the first poll after the minute rolls (30s ticks).
    test.setTimeout(240_000);
    await pageA.goto(threadUrl);
    const bell = pageA.getByRole("button", { name: /notifications, 1 unread/ });
    await expect(bell).toBeVisible({ timeout: 150_000 });
    await bell.click();
    const panel = pageA.getByRole("dialog").filter({ hasText: "notifications" });
    await expect(panel.getByText(new RegExp(`${penB} continued:`))).toBeVisible();
    await expect(panel.getByText(/B continues the bell thread/)).toBeVisible();
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("a moderation notice renders with no quote and no actor", async ({ page }) => {
  const penName = uniquePenName("modrow");
  const { email } = await signUp(page, { penName });

  const sql = await ownerSql();
  try {
    await sql`
      insert into notifications (recipient_id, kind, thread_id, created_at)
      select u.id, 'moderation', '20000000-0000-4000-8000-000000000001',
             date_trunc('minute', now() - interval '2 minutes')
      from "user" u where u.email = ${email}
    `;
  } finally {
    await sql.end();
  }

  await page.goto("/");
  const bell = page.getByRole("button", { name: /notifications, 1 unread/ });
  await expect(bell).toBeVisible();
  await bell.click();
  const panel = page.getByRole("dialog").filter({ hasText: "notifications" });
  await expect(panel.getByText(/was hidden by a steward/)).toBeVisible();
  await expect(panel.getByText("fixture opening stitch one")).toBeHidden();
});
