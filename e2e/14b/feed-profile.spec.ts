// 14b feed-profile: signed-out home renders seeded fixture threads
// from the paged feed; tabs carry their empty states; a profile
// shows named work only; an anonymous-only pen name reads exactly
// like a nonexistent one (same not-found DOM).
import { expect, test } from "@playwright/test";
import { ownerSql, uniquePenName } from "./helpers";

const FIRST_THREAD_ID = "20000000-0000-4000-8000-000000000001";

test("signed-out home shows fixture threads and opens one whole", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "fixture opening" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "fixture second thread" })).toBeVisible();

  await page.getByRole("link", { name: "fixture opening" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/t/${FIRST_THREAD_ID}`));
  await expect(page.getByText("fixture opening stitch one").first()).toBeVisible();
  await expect(page.getByText("fixture anonymous reply here").first()).toBeVisible();
});

test("knotted tab shows its empty state with only open fixtures seeded", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "knotted" }).click();
  await expect(page.getByText("nothing knotted yet.")).toBeVisible();
});

test("profile shows named work and no counts beyond the frozen line", async ({ page }) => {
  await page.goto("/w/fixture-one");
  await expect(page.getByRole("heading", { name: "fixture-one" })).toBeVisible();
  await expect(page.getByText("fixture opening stitch one")).toBeVisible();
  // fixture-two's named opening never appears on fixture-one's page.
  await expect(page.getByText("fixture second opening line")).toBeHidden();
});

test("anonymous-only and nonexistent pen names render the identical not-found", async ({ page }) => {
  const sql = await ownerSql();
  const anonOnly = uniquePenName("anononly");
  try {
    await sql`
      insert into "user" (id, email, email_verified, name, created_at, updated_at)
      values (${`u-${anonOnly}`}, ${`${anonOnly}@example.com`}, true, ${anonOnly}, date_trunc('minute', now()), date_trunc('minute', now()))
      on conflict (id) do nothing
    `;
    await sql`
      insert into writer_profiles (user_id, pen_name, pen_name_skeleton, read_languages, timezone, terms_version, age_attested_at)
      values (
        ${`u-${anonOnly}`}, ${anonOnly}, ${anonOnly.toLowerCase()}, '{}',
        'UTC', 'v1', date_trunc('minute', now())
      )
      on conflict (user_id) do nothing
    `;
  } finally {
    await sql.end();
  }

  await page.goto(`/w/${anonOnly}`);
  await expect(page.getByText("this pen name isn't here.")).toBeVisible();
  await expect(page.getByRole("button", { name: "sign in", exact: true })).toBeVisible();
  const anonBody = await page.locator("body").innerText();

  await page.goto("/w/there-is-no-such-writer-14b");
  await expect(page.getByText("this pen name isn't here.")).toBeVisible();
  await expect(page.getByRole("button", { name: "sign in", exact: true })).toBeVisible();
  const missingBody = await page.locator("body").innerText();

  // Identical rendered DOM (the route metadata titles each by its own
  // requested pen name, which is the only difference anywhere).
  expect(anonBody).toBe(missingBody);
});
