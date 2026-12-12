// 14b continue-header: the magic-link continue page carries
// Referrer-Policy: no-referrer (the token never leaks via Referer).
import { expect, test } from "@playwright/test";
import {
  openSignInDialog,
  readMagicLink,
  requestMagicLink,
  uniqueEmail,
  setFreshClientIp,
} from "./helpers";

test("continue page sends referrer-policy no-referrer", async ({ page }) => {
  const email = uniqueEmail("cont");
  await setFreshClientIp(page);
  await page.goto("/");
  await openSignInDialog(page);
  await requestMagicLink(page, email);
  const url = await readMagicLink(email);
  const parsed = new URL(url);

  const response = await page.goto(parsed.pathname + parsed.search);
  expect(response?.status()).toBe(200);
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page.getByRole("button", { name: /continue/ })).toBeVisible();
});
