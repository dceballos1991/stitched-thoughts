import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  claimViaDialog,
  openSignInDialog,
  uniqueEmail,
  setFreshClientIp,
  waitForTurnstileToken,
} from "../14b/helpers";

// Plan 03 browser flow (local DB + fake mailer outbox file; never
// Resend): email -> continue -> signed in, at phone width. The
// pen-name claim completion (14b dialog) runs in the third test.
//
// Run with the dev-server env used by plan 03 verification:
// DATABASE_URL (app_runtime), BETTER_AUTH_URL=http://127.0.0.1:3100,
// BETTER_AUTH_SECRET, MAIL_TRANSPORT=fake, FAKE_MAIL_OUTBOX_FILE set,
// and TURNSTILE_SECRET_KEY unset (the 14b widget supplies tokens).

function outboxFile(): string {
  const file = process.env.FAKE_MAIL_OUTBOX_FILE?.trim();
  if (!file) throw new Error("FAKE_MAIL_OUTBOX_FILE is required");
  return file;
}

async function readOutbox(): Promise<
  { kind: string; to: string; url?: string }[]
> {
  const file = outboxFile();
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (existsSync(file)) {
      const lines = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "");
      if (lines.length > 0) {
        return lines.map((line) => JSON.parse(line) as {
          kind: string;
          to: string;
          url?: string;
        });
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("fake outbox stayed empty");
}

test.use({ viewport: { width: 390, height: 844 } });

test("email link lands on continue and signs in without consuming on load", async ({
  page,
}) => {
  await setFreshClientIp(page);
  // Unique registrable domain: the per-domain cohort bucket caps
  // sends per domain per day, and this spec runs repeatedly.
  const email = uniqueEmail("e2e");
  await page.goto("/sign-in");
  await page.getByLabel("email", { exact: true }).fill(email);
  await waitForTurnstileToken(page);
  await page.getByRole("button", { name: /send the link/ }).click();
  await expect(page.getByText(/check your email/)).toBeVisible();

  const outbox = await readOutbox();
  const mail = outbox.find((entry) => entry.to === email);
  expect(mail?.url).toContain("/sign-in/continue?token=");

  const continuePath = new URL(mail?.url ?? "").pathname +
    new URL(mail?.url ?? "").search;
  await page.goto(continuePath);
  await expect(
    page.getByRole("heading", { name: /continue to stitched thoughts/ }),
  ).toBeVisible();
  // Loading the page stripped the token from the address bar and
  // consumed nothing: Continue is still there to press.
  expect(page.url()).not.toContain("token=");
  await page.getByRole("button", { name: /continue/ }).click();
  await page.waitForURL((url) => url.pathname === "/");
  const session = await page.evaluate(async () => {
    const response = await fetch("/api/auth/get-session");
    return (await response.json()) as {
      user?: { email?: string } | null;
    } | null;
  });
  expect(session?.user?.email).toBe(email);
});

test("expired link copy shows after a failed verify redirect", async ({
  page,
}) => {
  await page.goto("/sign-in/continue?error=INVALID_TOKEN");
  await expect(page.getByText(/this link has expired/)).toBeVisible();
});

test("claim completes in the browser dialog", async ({ page }) => {
  await setFreshClientIp(page);
  const email = uniqueEmail("claim");
  const penName = `claim${Date.now().toString(36)}`.slice(0, 20);

  await page.goto("/");
  await page.getByRole("button", { name: "sign in", exact: true }).click();
  await page.getByLabel("email", { exact: true }).fill(email);
  await waitForTurnstileToken(page);
  await page.getByRole("button", { name: "send a sign-in link" }).click();
  await expect(page.getByText(/check your email/)).toBeVisible();

  const outbox = await readOutbox();
  const mail = outbox.filter((entry) => entry.to === email).pop();
  expect(mail?.url).toContain("/sign-in/continue?token=");
  const continuePath = new URL(mail?.url ?? "").pathname + new URL(mail?.url ?? "").search;
  await page.goto(continuePath);
  await page.getByRole("button", { name: /continue/ }).click();
  await page.waitForURL((url) => url.pathname === "/");

  // The 14b dialog claim step (unclaimed session on this browser),
  // entered via the explicit claim entry; the helper waits for the
  // Turnstile token before claiming.
  await openSignInDialog(page);
  await claimViaDialog(page, penName);

  await page.goto("/me");
  await expect(page.getByRole("heading", { name: penName })).toBeVisible();
});
