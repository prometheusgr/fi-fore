import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
  getPreviousMonth,
} from "./helpers/test-data";

// #1480: an item returned from Days › Show reviewed is always back in Needs Review, where the user can see it.

// Shares no name word with the seeded charges, so fi-fore suggests no match and the plan line keeps its row (#2338, #2390).
const PLAN_NAME = "Water bill";

const CURRENT_MONTH = getCurrentMonth();
const PREVIOUS_MONTH = getPreviousMonth(CURRENT_MONTH);

async function seedTransaction(page: Page, stamp: string, category: string) {
  await createTransaction(page, { date: `${CURRENT_MONTH}-05`, description: `Coffee ${stamp}`, amount: -4, category });
}

// Enough open rows that Needs Review runs past one screen, as on a real month.
async function seedLongMonth(page: Page, stamp: string) {
  const category = `E2E-filler-${stamp}`;
  await createCategory(page, category);
  for (let i = 1; i <= 30; i++) {
    await createTransaction(page, { date: `${CURRENT_MONTH}-0${(i % 9) + 1}`, description: `Filler ${i} ${stamp}`, amount: -1 - i, category });
  }
}

async function openDays(page: Page) {
  await page.goto(`/days?month=${CURRENT_MONTH}`);
  await page.waitForLoadState("networkidle");
}

async function markReviewed(page: Page, row: Locator) {
  await row.locator('input[type="checkbox"]').first().check();
  await page.locator('#needs-review-section [data-action="mark-reviewed"]').click();
  await expect(row).toHaveCount(0);
}

async function returnFromReviewed(page: Page, label: string) {
  const reviewed = page.getByTestId("reviewed-items");
  await Promise.all([
    page.waitForResponse((resp) => resp.url().includes("/reviewed") && resp.ok()),
    reviewed.locator("summary").click(),
  ]);
  const row = reviewed.getByTestId("txn-row").filter({ hasText: label });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Return to Needs Review" }).click();
  await expect(reviewed.getByTestId("txn-row").filter({ hasText: label })).toHaveCount(0);
}

test.describe("Days: Return to Needs Review (#1480)", () => {
  test("a transaction comes back into view in Needs Review", async ({ page }) => {
    const stamp = `ret-txn-${Date.now()}`;
    // Sorts ahead of the filler group, so the row lands far above the Reviewed list.
    const category = `E2E-a-${stamp}`;
    await createCategory(page, category);
    await seedTransaction(page, stamp, category);
    await seedLongMonth(page, stamp);
    await openDays(page);
    const row = page.locator("#needs-review-section .unmatched-transaction-row").filter({ hasText: `Coffee ${stamp}` });

    await markReviewed(page, row);
    await returnFromReviewed(page, `Coffee ${stamp}`);

    await expect(row).toBeInViewport();
  });

  test("a row the view can't show is named, not left to vanish", async ({ page }) => {
    const stamp = `ret-hidden-${Date.now()}`;
    const category = `E2E-${stamp}`;
    await createCategory(page, category);
    await seedTransaction(page, stamp, category);
    await openDays(page);
    const row = page.locator("#needs-review-section .unmatched-transaction-row").filter({ hasText: `Coffee ${stamp}` });
    await markReviewed(page, row);
    // The next load leaves the row out, as a view filtered to another account type would.
    await page.route(/\/days\?/, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/<li class="txn-row[^"]*unmatched-transaction-row"(?:(?!<\/li>)[\s\S])*?Coffee ret-hidden[\s\S]*?<\/li>/, "");
      await route.fulfill({ response, body });
    });

    await returnFromReviewed(page, `Coffee ${stamp}`);

    await expect(page.getByTestId("returned-elsewhere")).toHaveText(
      "Returned to Needs Review, but it isn't shown in this view. Check the account types selected.",
    );
  });

  test("a forecast comes back into view in Needs Review", async ({ page }) => {
    const stamp = `ret-fc-${Date.now()}`;
    const category = `E2E-${stamp}`;
    await createCategory(page, category);
    const forecast = await createForecast(page, { category, amount: -60, frequency: "monthly", target_month: CURRENT_MONTH, notes: PLAN_NAME });
    await seedTransaction(page, stamp, "Uncategorized");
    await seedLongMonth(page, stamp);
    await openDays(page);
    const row = page.locator(`#needs-review-section .unmatched-forecast-row:has(input[data-forecast-id="${forecast.id}"])`);

    await markReviewed(page, row);
    await returnFromReviewed(page, PLAN_NAME);

    await expect(row).toBeInViewport();
  });

  test("a delayed-in forecast comes back into view in Needs Review", async ({ page }) => {
    const stamp = `ret-delay-${Date.now()}`;
    const category = `E2E-${stamp}`;
    await createCategory(page, category);
    const forecast = await createForecast(page, { category, amount: -60, frequency: "monthly", target_month: PREVIOUS_MONTH, notes: PLAN_NAME });
    const delayed = await page.request.post(`/api/forecast/items/${forecast.id}/delay`, {
      data: { fromMonth: PREVIOUS_MONTH, toMonth: CURRENT_MONTH },
    });
    expect(delayed.ok()).toBe(true);
    await seedTransaction(page, stamp, "Uncategorized");
    await seedLongMonth(page, stamp);
    await openDays(page);
    const row = page
      .locator(`#needs-review-section .unmatched-forecast-row:has(input[data-forecast-id="${forecast.id}"])`)
      .filter({ has: page.locator(`[data-occurrence-month="${PREVIOUS_MONTH}"]`) });

    await markReviewed(page, row);
    await returnFromReviewed(page, PLAN_NAME);

    await expect(row).toBeInViewport();
  });
});
