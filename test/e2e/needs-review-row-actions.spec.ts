import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
  getPreviousMonth,
} from "./helpers/test-data";

/** #1021: low-confidence suggestions stay hidden and each Needs Review row has one primary action. */

const MONTH = getCurrentMonth();

test.describe("Needs Review row actions", () => {
  const forecastIds: number[] = [];

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) await deleteForecast(page, id);
    forecastIds.length = 0;
  });

  async function seedPair(page: Page, stamp: number, forecastAmount: number, txnAmount: number, weak = false) {
    const sameCategory = `E2E-Act-${stamp}`;
    await createCategory(page, sameCategory);
    const forecast = await createForecast(page, {
      category: sameCategory,
      amount: forecastAmount,
      frequency: "once",
      target_month: MONTH,
      notes: `Plan ${stamp}`,
    });
    forecastIds.push(forecast.id);
    const txnCategory = `E2E-ActT-${stamp}`;
    await createCategory(page, txnCategory);
    await createTransaction(page, {
      date: `${MONTH}-05`,
      description: `Spend ${stamp}`,
      amount: txnAmount,
      category: weak ? txnCategory : sameCategory,
    });
    await page.goto(`/days?month=${MONTH}`);
    await page.waitForLoadState("networkidle");
    return {
      forecastRow: page.locator(".unmatched-forecast-row").filter({ hasText: `Plan ${stamp}` }),
      transactionRow: page.locator(".unmatched-transaction-row").filter({ hasText: `Spend ${stamp}` }),
    };
  }

  test("a likely match is one row, the charge's, with Accept as its only primary action (#2338)", async ({ page }) => {
    const stamp = Date.now();
    const { forecastRow } = await seedPair(page, stamp, -120, -120);
    await expect(forecastRow).toHaveCount(0);
    const row = page.getByTestId("review-group-suggested").getByTestId("txn-row").filter({ hasText: `Spend ${stamp}` });
    await expect(row.locator(".btn-primary:visible")).toHaveCount(1);
    await expect(row.locator(".btn-confirm-inline")).toHaveText("Accept");
    await expect(row.getByRole("button", { name: "Create plan item" })).toHaveCount(0);
  });

  test("a forecast row with only a weak match hides it and leads with Find Match", async ({ page }) => {
    const { forecastRow } = await seedPair(page, Date.now(), -5000, -3, true);
    await expect(forecastRow.locator(".confidence-badge")).toHaveCount(0);
    await expect(forecastRow.locator(".btn-confirm-inline")).toHaveCount(0);
    await expect(forecastRow.locator(".btn-primary:visible")).toHaveCount(1);
    await expect(forecastRow.locator(".btn-find-match")).toHaveClass(/btn-primary/);
  });

  test("an unmatched plan item opens the past charges behind it (#1554)", async ({ page }) => {
    const stamp = Date.now();
    const category = `E2E-Past-${stamp}`;
    const earlier = getPreviousMonth(MONTH);
    await createCategory(page, category);
    const gym = await createForecast(page, {
      category,
      amount: -40,
      frequency: "monthly",
      target_month: earlier,
      notes: `Gym ${stamp}`,
    });
    forecastIds.push(gym.id);
    const paid = await createTransaction(page, { date: `${earlier}-05`, description: `FitClub ${stamp}`, amount: -40, category });
    await createMatch(page, { forecastItemId: gym.id, transactionId: paid.id, forecastMonth: earlier });
    await page.goto(`/days?month=${MONTH}`);

    const row = page.locator(".unmatched-forecast-row").filter({ hasText: `Gym ${stamp}` });
    const past = row.getByTestId("past-charges");
    await expect(past.getByText(`FitClub ${stamp}`)).toBeHidden();
    await past.getByText("Past charges · 1").click();
    const charge = past.getByRole("row").filter({ hasText: `FitClub ${stamp}` });
    await expect(charge.getByRole("cell")).toHaveText([/\d{4}$/,`FitClub ${stamp}`, "$40.00"]);

    // #1704: the history reads at the row's full width, not beside the label.
    const pastBox = await past.boundingBox();
    const bodyBox = await row.locator(".txn-row-body").boundingBox();
    expect(Math.abs(pastBox!.width - bodyBox!.width)).toBeLessThan(2);
  });

  test("a transaction row keeps Create plan item, under Other (#2338)", async ({ page }) => {
    const { transactionRow } = await seedPair(page, Date.now(), -5000, -3, true);
    await expect(transactionRow.locator(".btn-primary:visible")).toHaveCount(1);
    await expect(transactionRow.locator(".btn-find-match")).toHaveClass(/btn-primary/);
    await transactionRow.getByTestId("row-other").click();
    await expect(transactionRow.getByRole("menuitem", { name: "Create plan item" })).toBeVisible();
  });
});
