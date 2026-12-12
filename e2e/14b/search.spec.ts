// 14b search: typing is a POST (words never enter the URL or
// history), ?q= entry links are read once and stripped, the dialog
// clears on close, anonymous matches carry no byline, and a blocked
// hand's thread disappears from results.
import { expect, test } from "@playwright/test";
import { signUp, uniquePenName } from "./helpers";

test("typed words never enter the URL; ?q= entry words strip on mount", async ({ page }) => {
  await page.goto("/search");
  await page.getByRole("combobox", { name: "search" }).fill("fixture");
  await expect(page.getByRole("option").first()).toBeVisible();
  expect(page.url()).not.toContain("fixture");
  expect(page.url()).not.toContain("q=");

  await page.goto("/search?q=fixture");
  await expect(page.getByRole("combobox", { name: "search" })).toHaveValue("fixture");
  await page.waitForURL((url) => url.pathname === "/search" && url.search === "");
  await expect(page.getByRole("option").first()).toBeVisible();
});

test("the header dialog clears its words on close and on reopen", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "search", exact: true }).click();
  const dialogInput = page.getByRole("combobox", { name: "search" });
  await dialogInput.fill("fixture");
  await expect(page.getByRole("dialog").getByRole("option").first()).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(dialogInput).toBeHidden();

  await page.getByRole("button", { name: "search", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "search" })).toHaveValue("");
});

test("an anonymous match shows no byline", async ({ page }) => {
  await page.goto("/search");
  await page.getByRole("combobox", { name: "search" }).fill("anonymous reply");
  const row = page.getByRole("option").filter({ hasText: "fixture anonymous reply here" });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("fixture-one");
  await expect(row).not.toContainText("fixture-two");
});

test("a blocked hand's thread leaves the results", async ({ page }) => {
  await signUp(page, { penName: uniquePenName("blocker") });

  await page.goto("/search");
  await page.getByRole("combobox", { name: "search" }).fill("fixture opening stitch");
  await expect(page.getByText("fixture opening stitch one").first()).toBeVisible();

  // Block fixture-one's hand from the thread itself (stitch note).
  await page.goto("/t/20000000-0000-4000-8000-000000000001");
  await page.getByRole("button", { name: /stitch 1 of 2 by fixture-one/ }).click();
  await page.getByRole("button", { name: "block", exact: true }).click();
  await expect(page.getByText("blocked. you won't see this hand.")).toBeVisible();

  await page.goto("/search");
  await page.getByRole("combobox", { name: "search" }).fill("fixture opening stitch");
  await expect(page.getByText("fixture opening stitch one")).toBeHidden();
});
