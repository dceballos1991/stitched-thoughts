// 14b hand-share: a claimed writer draws a hand mark (pointer drag
// on the pad), opens a thread a second writer continues, knots it
// as opener, and the share sheet shows the thread link.
import { expect, test } from "@playwright/test";
import { signUp, uniquePenName } from "./helpers";

test("hand mark draws and persists; knot then share shows the thread link", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const penName = uniquePenName("handx");
  await signUp(page, { penName });

  await page.goto("/me");
  await page.getByRole("button", { name: "make your hand mark" }).click();
  const pad = page.getByRole("application", { name: /drawing pad/ });
  await expect(pad).toBeVisible();
  const box = await pad.boundingBox();
  if (box === null) {
    throw new Error("pad has no box");
  }
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.35, { steps: 12 });
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.55, { steps: 12 });
  await page.mouse.up();
  await page.getByRole("button", { name: "use this mark" }).click();
  await expect(page.getByText("hand mark saved.")).toBeVisible();
  await expect(page.getByRole("img", { name: `${penName}'s hand mark` }).first()).toBeVisible();

  // A opens a thread; B continues it; A (opener) knots it.
  await page.goto("/");
  await page.getByRole("button", { name: "start a thread" }).click();
  await page.getByPlaceholder("begin the thread...").click();
  await page.keyboard.type("a thread to knot and share");
  await page.getByRole("button", { name: "open thread" }).click();
  await page.waitForURL(/\/t\//);
  const threadUrl = page.url();
  const threadId = threadUrl.split("/t/")[1] ?? "";

  const contextB = await browser.newContext();
  try {
    const pageB = await contextB.newPage();
    await signUp(pageB, { penName: uniquePenName("knotb") });
    await pageB.goto(threadUrl);
    const boxB = pageB.getByPlaceholder("continue the thread...");
    await boxB.click();
    await pageB.keyboard.type("a second hand answers");
    await pageB.getByRole("button", { name: "add a stitch" }).click();
    await expect
      .poll(
        async () => (await boxB.count()) === 0 || (await boxB.inputValue()) === "",
        { timeout: 20_000 },
      )
      .toBe(true);
    await expect(pageB.getByText("a second hand answers")).toBeVisible({ timeout: 20_000 });
  } finally {
    await contextB.close();
  }

  // A third stitch (after B's, so not twice-in-row) reaches the knot minimum.
  await page.goto(threadUrl);
  const boxA = page.getByPlaceholder("continue the thread...");
  await boxA.click();
  await page.keyboard.type("and a third hand closes it");
  await page.getByRole("button", { name: "add a stitch" }).click();
  await expect(page.getByText("and a third hand closes it").first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "knot it" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "knot it" }).click();
  // The slip is offered right after knotting; the link input carries it.
  const linkInput = page.getByLabel("thread link");
  await expect(linkInput).toBeVisible({ timeout: 20_000 });
  await expect(linkInput).toHaveValue(new RegExp(`/t/${threadId}`));
});
