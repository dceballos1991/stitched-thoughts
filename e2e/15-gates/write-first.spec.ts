import { expect, test } from "@playwright/test";

// Plan 15 product gates, demo/sim wiring (pre-14b): the sound desk
// starts silent on a fresh profile (D-18) and only builds audio once
// the writer explicitly turns sound on. Run against a dev server on
// the localhost origin (PLAYWRIGHT_BASE_URL=http://localhost:3100):
// Next dev blocks cross-origin dev resources from 127.0.0.1, which
// leaves the app shell unhydrated (same fact plan 03 recorded for
// passkey). The full acceptance flows
// need 14b to mount WriteFirstGate/SoundOffer/ScriptMeter in the
// composers (14b owns those mounts), so they are fixme until that
// landing — the same handoff plan 03 used for its 14b specs. The
// gate logic itself is covered by src/features/gates/gates.test.tsx
// over a fake SignInGateContextValue.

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

// Acceptance run (after 14b mounts the gates in both composers):
// signed-out at 390px, write a stitch, publish, see only
// "name it when you publish.", claim a pen name through the auth
// dialog, and the stitch lands with the pen name chosen only at
// publish. Selectors for the composer textarea land with 14b's
// composer rewiring; verify them when unfixme-ing.
test.fixme(
  "acceptance: signed-out write-first lands the stitch after claim at publish",
  async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("name it when you publish.")).toBeVisible();
  },
);

// Acceptance run (after 14b mounts SoundOffer): fresh profile stays
// silent; after the first published stitch the desk offers sound
// once ("the desk has sounds. turn them on?"), and "not now"
// persists off so it never re-offers to that account.
test.fixme(
  "acceptance: fresh profile silent until the first-stitch sound offer",
  async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByText("the desk has sounds. turn them on?"),
    ).toBeVisible();
  },
);

// Acceptance run (after 14b mounts ScriptMeter): typing Japanese in
// the composer at phone width meters characters (120 per stitch)
// from shared LIMITS, never words.
test.fixme(
  "acceptance: Japanese stitch meters characters at phone width",
  async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/\/ 120 characters/)).toBeVisible();
  },
);
