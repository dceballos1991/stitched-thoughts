// 15 write-first acceptance (14b post-mount, http mode against a
// manual dev server with FAKE_MAIL_OUTBOX_FILE set): a signed-out
// stitch held at publish lands after claim at 390px; the sound
// offer appears on /me after the first kept day; ScriptMeter counts
// Japanese by characters and dangers over the stitch limit.
import { expect, test } from "@playwright/test";
import {
  claimViaDialog,
  readMagicLink,
  requestMagicLink,
  seedPublishThread,
  signUp,
  uniqueEmail,
  uniquePenName,
} from "../14b/helpers";

test.use({ viewport: { width: 390, height: 844 } });

async function countAudioContexts(page: import("@playwright/test").Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __audioContexts: number }).__audioContexts,
  );
}

async function instrumentAudioContexts(
  page: import("@playwright/test").Page,
): Promise<void> {
  await page.addInitScript(() => {
    const target = window as unknown as {
      __audioContexts: number;
      AudioContext?: typeof AudioContext;
    };
    target.__audioContexts = 0;
    const Original = window.AudioContext;
    if (Original) {
      target.AudioContext = class extends Original {
        constructor(...args: ConstructorParameters<typeof AudioContext>) {
          super(...args);
          target.__audioContexts += 1;
        }
      };
    }
  });
}

test("fresh profile is silent: sound starts off and builds no AudioContext", async ({
  page,
}) => {
  await instrumentAudioContexts(page);
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/stitched thoughts/i);

  const toggle = page.getByRole("button", { name: /^sound: sound off\./ });
  // Cold dev compiles can keep the shell unhydrated for a while.
  await expect(toggle).toBeVisible({ timeout: 30_000 });

  // A gesture alone must not wake the desk while sound is unset/off.
  await page.evaluate(() => {
    document.dispatchEvent(new Event("pointerdown"));
  });
  expect(await countAudioContexts(page)).toBe(0);
  expect(
    await page.evaluate(() => localStorage.getItem("st-sound:signed-out")),
  ).toBeNull();
});

test("turning sound on persists the signed-out key and only then builds audio", async ({
  page,
}) => {
  await instrumentAudioContexts(page);
  await page.goto("/");
  const toggle = page.getByRole("button", { name: /^sound: sound off\./ });
  await expect(toggle).toBeVisible({ timeout: 30_000 });

  await toggle.click();
  await expect(
    page.getByRole("button", { name: /^sound: sounds on\./ }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("st-sound:signed-out")),
  ).toBe("sounds");
  expect(await countAudioContexts(page)).toBeGreaterThanOrEqual(1);
});


test("signed-out stitch lands after claim at 390px", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const penName = uniquePenName("wf");
  const email = uniqueEmail("wf");

  await page.goto(`/t/${await seedPublishThread()}`);
  const box = page.getByPlaceholder("continue the thread...");
  await box.click();
  await page.keyboard.type("held words from outside the gate");
  await page.getByRole("button", { name: "add a stitch" }).click();

  // The ask interrupts at publish (dialog), never at typing.
  await expect(page.getByLabel("email", { exact: true })).toBeVisible();
  await requestMagicLink(page, email);
  const url = await readMagicLink(email);

  // Continue the link in a second tab on the same browser profile,
  // then claim through the first tab's still-open dialog: the gate
  // that held the words resumes, transfers the resting draft, and
  // publishes it (the cross-partition transfer is same-tab by
  // design, plan 14a).
  const claimPage = await page.context().newPage();
  const parsed = new URL(url);
  await claimPage.goto(parsed.pathname + parsed.search);
  await claimPage.getByRole("button", { name: /continue/ }).click();
  await claimPage.waitForURL((current) => current.pathname === "/");
  await claimPage.close();

  await claimViaDialog(page, penName);
  await expect(page.getByText("stitched.")).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByText("held words from outside the gate").last(),
  ).toBeVisible();
});

test("sound offer appears on /me after the first kept day (http)", async ({ page }) => {
  const penName = uniquePenName("snd");
  await signUp(page, { penName });

  // First stitch keeps today.
  await page.goto(`/t/${await seedPublishThread()}`);
  const box = page.getByPlaceholder("continue the thread...");
  await box.click();
  await page.keyboard.type("a first stitch for the sound offer");
  await page.getByRole("button", { name: "add a stitch" }).click();
  await expect(page.getByText("stitched.")).toBeVisible({ timeout: 20_000 });

  await page.goto("/me");
  await expect(page.getByText("the desk has sounds. turn them on?")).toBeVisible();
});

test("ScriptMeter counts Japanese by characters and dangers over the stitch limit", async ({ page }) => {
  await page.goto(`/t/${await seedPublishThread()}`);
  const box = page.getByPlaceholder("continue the thread...");
  await box.click();
  await page.keyboard.type("あ".repeat(121));

  const meter = page.getByText("121 / 120 characters");
  await expect(meter).toBeVisible();
  expect((await meter.getAttribute("class")) ?? "").toContain("text-danger");
  await expect(page.getByText(/left today/)).toBeVisible();
});
