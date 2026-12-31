import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
  getPreviousMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

/** #1092: a budgeted row shows a today tick and ahead/under-pace words for the current month only. */

const MONTH = getCurrentMonth();
const VIEW = '[data-testid="category-view"]';
const PACE_WORDS = /^(on pace|\$[\d,]+ (ahead of|under) pace)$/;

test.describe("Days - category pace", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  async function seedBudgeted(page: import("@playwright/test").Page, month: string) {
    const category = `E2E-PACE-${month}-${Date.now()}`;
    await createCategory(page, category);
    await createForecast(page, {
      category,
      amount: -600,
      frequency: "monthly",
      target_month: month,
      forecast_type: "category",
    });
    await createTransaction(page, { date: `${month}-01`, description: `Shop ${category}`, amount: -80, category });
    return category;
  }

  const row = (page: import("@playwright/test").Page, category: string) =>
    page.locator(`${VIEW} [data-testid="category-row"]`).filter({ hasText: category });

  test("current month shows tick, spent-vs-month text and pace words", async ({ page }) => {
    const category = await seedBudgeted(page, MONTH);
    await page.goto(`/days?month=${MONTH}&tab=categories`);
    const cell = row(page, category).getByTestId("category-difference");
    await expect(cell.getByTestId("category-pace")).toHaveText(/^13% went out · \d+% through month$/);
    await expect(cell.getByTestId("category-pace-words")).toHaveText(PACE_WORDS);
    await expect(cell.getByTestId("category-pace-tick")).toBeAttached();
    await expect(cell.getByRole("img")).toHaveAttribute("aria-label", /13% of plan went out, \d+% through the month/);
  });

  test("past month shows no pace", async ({ page }) => {
    const month = getPreviousMonth(MONTH);
    const category = await seedBudgeted(page, month);
    await page.goto(`/days?month=${month}&tab=categories`);
    await expect(row(page, category)).toBeVisible();
    await expect(page.locator(`${VIEW} [data-testid="category-pace"]`)).toHaveCount(0);
    await expect(page.locator(`${VIEW} [data-testid="category-pace-tick"]`)).toHaveCount(0);
  });

  test("phone width carries pace in the summary line without horizontal scroll", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const category = await seedBudgeted(page, MONTH);
    await page.goto(`/days?month=${MONTH}&tab=categories`);
    await expect(row(page, category).locator(".category-row-summary")).toContainText(/(on pace|(ahead of|under) pace)/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });
});
