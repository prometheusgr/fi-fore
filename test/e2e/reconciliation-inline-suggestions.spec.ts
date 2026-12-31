import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
} from "./helpers/test-data";
import { reviewGroup, suggestedRow } from "./helpers/needs-review";

/**
 * E2E tests for Reconciliation Inline Match Suggestions
 *
 * These tests verify inline suggestion display, confidence badges,
 * confirm button behavior, and sorting by confidence.
 */

test.describe("Reconciliation - Inline Match Suggestions", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const UNIQUE_CAT_1 = `E2E-Inline1-${Date.now()}`;
  const UNIQUE_CAT_2 = `E2E-Inline2-${Date.now()}`;

  const forecastIds: number[] = [];

  test.beforeEach(async ({ page }) => {
    // Create two categories with matching forecasts and transactions
    // to ensure inline suggestions appear with confidence scores
    await createCategory(page, UNIQUE_CAT_1);
    await createCategory(page, UNIQUE_CAT_2);

    // Forecast 1: exact amount match for high confidence
    const f1 = await createForecast(page, {
      category: UNIQUE_CAT_1,
      amount: -120,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: "E2E inline test 1",
    });
    forecastIds.push(f1.id);

    // Transaction 1: same category and amount for high confidence match
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-05`,
      description: `${UNIQUE_CAT_1} purchase`,
      amount: -120,
      category: UNIQUE_CAT_1,
    });

    // Forecast 2: different amount for lower confidence
    const f2 = await createForecast(page, {
      category: UNIQUE_CAT_2,
      amount: -200,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: "E2E inline test 2",
    });
    forecastIds.push(f2.id);

    // Transaction 2: same category but slightly different amount
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-08`,
      description: `${UNIQUE_CAT_2} purchase`,
      amount: -185,
      category: UNIQUE_CAT_2,
    });

    // Navigate to the reconciliation page
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");
  });

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) {
      await deleteForecast(page, id);
    }
    forecastIds.length = 0;
  });


  // A second plan line wants the same charge; the first claims it, so this one keeps its own row (#2338).
  async function seedRival(page: import("@playwright/test").Page) {
    const rival = await createForecast(page, {
      category: UNIQUE_CAT_1,
      amount: -120,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: "E2E inline rival",
    });
    forecastIds.push(rival.id);
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    return page.locator(`.unmatched-forecast-row:has(input[data-forecast-id="${rival.id}"])`);
  }

  test("a plan line whose top match is taken names it in full, with its confidence (#2046)", async ({ page }) => {
    const row = await seedRival(page);
    const match = row.getByTestId("txn-row-match");
    await expect(match).toContainText("Top match:");
    await expect(match.locator(".txn-row-money")).toBeVisible();
    await expect(match.locator(".confidence-badge")).toContainText("%");
  });

  test("a suggested match sits on its charge's row, says which plan it matches, and Accept is its one primary (#2338)", async ({
    page,
  }) => {
    const row = suggestedRow(page, forecastIds[0]);
    await expect(row).toContainText(`${UNIQUE_CAT_1} purchase`);
    await expect(row.locator(".match-cmp")).toContainText("E2E inline test 1");
    await expect(row.locator(".btn-primary")).toHaveCount(1);
    await expect(row.locator(".btn-confirm-inline")).toHaveText("Accept");
  });

  test("a plan line without suggestions reads 'No match yet'", async ({
    page,
  }) => {
    const uniqueCat = `E2E-NoMatch-${Date.now()}`;
    await createCategory(page, uniqueCat);
    const f = await createForecast(page, {
      category: uniqueCat,
      amount: -999,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: "No match expected",
    });
    forecastIds.push(f.id);

    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");

    const row = page.locator(`.unmatched-forecast-row:has(input[data-forecast-id="${f.id}"])`);
    await expect(row.getByTestId("txn-row-match")).toHaveText("No match yet");
  });

  test("suggested matches are sorted by confidence (highest first)", async ({ page }) => {
    const rows = reviewGroup(page, "suggested").locator(".btn-confirm-inline");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("data-forecast-id", String(forecastIds[0]));
    await expect(rows.nth(1)).toHaveAttribute("data-forecast-id", String(forecastIds[1]));
  });

  test("Find Match stays under Other, for the charge and for its plan line", async ({ page }) => {
    const row = suggestedRow(page, forecastIds[0]);
    await row.getByTestId("row-other").click();
    await expect(row.getByRole("menuitem", { name: "Find Match" })).toBeVisible();
    await expect(row.getByRole("menuitem", { name: "Match plan to another charge" })).toBeVisible();
  });

  test("clicking Accept creates the match and the row leaves Needs review", async ({
    page,
  }) => {
    const row = suggestedRow(page, forecastIds[0]);
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/api/reconciliation/"), { timeout: 10000 }),
      row.locator(".btn-confirm-inline").click(),
    ]);
    await expect(row).toHaveCount(0);
  });
});
