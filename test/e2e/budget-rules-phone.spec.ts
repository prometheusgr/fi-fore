import { test, expect } from "./fixtures";

// #2457: Budget Rules fits a 390px phone, no sideways scroll.
test("Budget Rules does not scroll sideways at 390px", async ({ page }) => {
  for (const [name, account_type] of [
    ["Joint Everyday Checking Account", "cash"],
    ["Retirement Brokerage Investment Account", "investment"],
    ["Rewards Credit Card", "credit"],
  ]) {
    await page.request.post("/api/accounts", { data: { name, account_type } });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/budget-rules/config");
  await page.waitForLoadState("networkidle");

  await expect(page.locator(".rule-category-badge").first()).toBeVisible();
  await expect(page.locator(".account-table tbody tr").first()).toBeVisible();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(390);
});
