// 14b auth-claim: the HTTP dialog email -> sent -> continue -> claim
// drive lands a claimed session; a second magic link for the same
// email signs the same account back in already claimed (no claim
// step). Manual server: FAKE_MAIL_OUTBOX_FILE set.
import { expect, test } from "@playwright/test";
import {
  continueWithMagicLink,
  openSignInDialog,
  readMagicLink,
  requestMagicLink,
  signUp,
  uniquePenName,
} from "./helpers";

test("magic link plus dialog claim lands a claimed session on /me", async ({ page }) => {
  const penName = uniquePenName();
  await signUp(page, { penName });

  await page.goto("/me");
  await expect(page.getByRole("heading", { name: penName })).toBeVisible();
  await expect(page.getByText("your writing — only you see this.")).toBeVisible();
  // The http-only controls mount on /me.
  await expect(page.getByRole("button", { name: "sign out everywhere" })).toBeVisible();
});

test("a second link for the same email is already claimed (no claim form)", async ({ page }) => {
  const penName = uniquePenName();
  const { email } = await signUp(page, { penName });

  // Sign out through the header pen-name menu.
  await page.goto("/");
  await page.getByRole("button", { name: penName }).click();
  await page.getByRole("menuitem", { name: /sign out/ }).click();
  await expect(page.getByRole("button", { name: "sign in", exact: true })).toBeVisible();

  await openSignInDialog(page);
  await requestMagicLink(page, email);
  const url = await readMagicLink(email);
  await continueWithMagicLink(page, url);

  // Claimed straight away: the header carries the pen name, and the
  // dialog never asks to claim again.
  await expect(page.getByRole("button", { name: penName })).toBeVisible();
  await page.goto("/me");
  await expect(page.getByRole("heading", { name: penName })).toBeVisible();
});
