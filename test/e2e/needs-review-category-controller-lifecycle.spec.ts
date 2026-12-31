import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import { createCategory, createTransaction, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2557: public/needs-review-category-controller.js follows the controller lifecycle (AGENTS.md).
const MONTH = getPreviousMonth();

async function seed(page: Page) {
  const stamp = Date.now();
  await seedOnboardedHousehold(page);
  const category = `E2E-2557-LC-${stamp}`;
  await createCategory(page, category);
  for (let i = 1; i <= 7; i++) {
    await createTransaction(page, { date: `${MONTH}-0${i}`, description: `STORE ${i} ${stamp}`, amount: -10, category });
  }
  await page.goto(`/days?month=${MONTH}&tab=review`);
  await page.waitForLoadState("networkidle");
  return page.locator(`[data-testid="review-category"][data-category="${category}"]`);
}

test.describe("Needs review category controller lifecycle (#2557)", () => {
  test("no inline handlers; data-action and data-testid hooks only", async ({ page }) => {
    const block = await seed(page);
    await expect(block.locator("[onclick], [onchange]")).toHaveCount(0);
    await expect(block.getByTestId("review-category-toggle")).toHaveAttribute("data-action", "toggle-review-category");
  });

  test("a repeated init and an htmx swap bind once: one click opens or closes once", async ({ page }) => {
    const block = await seed(page);
    await page.evaluate(() => {
      const w = window as AppWindow;
      w.NeedsReviewCategoryController!.init();
      w.NeedsReviewCategoryController!.init();
      document.dispatchEvent(new CustomEvent("htmx:afterSwap"));
    });
    const header = block.getByTestId("review-category-toggle");
    await header.click();
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(block.getByTestId("txn-row").filter({ visible: true })).toHaveCount(0);
    await header.click();
    await expect(header).toHaveAttribute("aria-expanded", "true");
    await expect(block.getByTestId("txn-row").filter({ visible: true })).toHaveCount(5);
  });

  test("after Needs review re-renders by htmx, a closed category stays closed and still toggles", async ({ page }) => {
    const block = await seed(page);
    const header = block.getByTestId("review-category-toggle");
    await header.click();
    await expect(header).toHaveAttribute("aria-expanded", "false");

    const before = await block.elementHandle();
    await page.evaluate(() => (window as AppWindow).ReconciliationController.reloadView());
    await expect.poll(() => before!.evaluate((el) => el.isConnected)).toBe(false);

    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(block.getByTestId("txn-row").filter({ visible: true })).toHaveCount(0);
    await header.click();
    await expect(header).toHaveAttribute("aria-expanded", "true");
    await expect(block.getByTestId("txn-row").filter({ visible: true })).toHaveCount(5);
  });

  test("Show N more, once used, stays used after an htmx swap", async ({ page }) => {
    const block = await seed(page);
    await block.getByTestId("review-category-more").click();
    await expect(block.getByTestId("txn-row").filter({ visible: true })).toHaveCount(7);
    await expect(block.getByTestId("txn-row").nth(5).locator(".transaction-checkbox")).toBeFocused();
    const before = await block.elementHandle();
    await page.evaluate(() => (window as AppWindow).ReconciliationController.reloadView());
    await expect.poll(() => before!.evaluate((el) => el.isConnected)).toBe(false);
    await expect(block.getByTestId("review-category-more")).toHaveCount(0);
    await expect(block.getByTestId("txn-row").filter({ visible: true })).toHaveCount(7);
  });
});
