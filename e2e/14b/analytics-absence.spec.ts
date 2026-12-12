// 14b analytics-absence: no analytics ingest is contacted on the
// core reading surfaces (PostHog env unset locally; the assertion
// is that not one request leaves for an analytics host).
import { expect, test } from "@playwright/test";

test("no analytics host is contacted on home, thread, or search", async ({ page }) => {
  const seen: string[] = [];
  page.on("request", (request) => {
    seen.push(request.url());
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "fixture opening" })).toBeVisible();
  await page.getByRole("link", { name: "fixture opening" }).first().click();
  await expect(page.getByText("fixture opening stitch one").first()).toBeVisible();
  await page.goto("/search");
  await page.getByRole("combobox", { name: "search" }).fill("fixture");
  await expect(page.getByRole("option").first()).toBeVisible();

  const offenders = seen.filter((url) =>
    /posthog|ingest|analytics|mixpanel|segment\.com|plausible/i.test(url),
  );
  expect(offenders).toEqual([]);
});
