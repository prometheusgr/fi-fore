import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
  getPreviousMonth,
} from "./helpers/test-data";

/**
 * E2E test for cross-month forecast matching bug
 *
 * This test verifies that when a January forecast is matched to a December transaction,
 * the forecast no longer appears in January's unmatched forecasts list.
 */

test.describe("Cross-Month Forecast Matching", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const PREV_MONTH = getPreviousMonth(CURRENT_MONTH);
  const UNIQUE_CATEGORY = `E2E-CrossMonth-${Date.now()}`;

  let forecastId: number;
  let transactionId: number;

  test.beforeEach(async ({ page }) => {
    // Create deterministic test data
    await createCategory(page, UNIQUE_CATEGORY);

    const forecast = await createForecast(page, {
      category: UNIQUE_CATEGORY,
      amount: -100,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: "Test cross-month forecast",
    });
    forecastId = forecast.id;

    const transaction = await createTransaction(page, {
      date: `${PREV_MONTH}-15`,
      account: "Test Account",
      description: `${UNIQUE_CATEGORY} payment`,
      amount: -100,
      category: UNIQUE_CATEGORY,
    });
    transactionId = transaction.id;
  });

  test.afterEach(async ({ page }) => {
    if (forecastId) {
      await deleteForecast(page, forecastId);
    }
  });

  test("forecast matched to previous month transaction should not appear in current month", async ({
    page,
  }) => {
    // Step 1: Navigate to current month reconciliation view
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");

    // Step 2: Verify the forecast appears in unmatched list
    const forecastRow = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecastId}"])`,
    );
    await expect(forecastRow).toBeVisible({ timeout: 5_000 });

    // Step 3: Click "Find Match" button to open the match modal
    const findMatchButton = forecastRow.locator(".btn-find-match");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/available-matches")),
      findMatchButton.click(),
    ]);

    // Modal should open
    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible({ timeout: 5_000 });

    // Step 4: Navigate to previous month using the month navigation
    const prevMonthButton = page.locator(".btn-modal-month-prev");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/available-matches")),
      prevMonthButton.click(),
    ]);

    // Step 5: Wait for transaction options to populate
    const transactionSelect = page.locator("#match-modal-select");
    await expect(transactionSelect).toBeVisible();

    await page.waitForFunction(() => {
      const sel = document.getElementById(
        "match-modal-select",
      ) as HTMLSelectElement | null;
      if (!sel) return false;
      return Array.from(sel.options).some((o) => o.value && o.value !== "");
    });

    // Select our known transaction
    const options = await transactionSelect.locator("option").all();
    let selectedValue: string | null = null;
    for (const opt of options) {
      const val = await opt.getAttribute("value");
      if (val === String(transactionId)) {
        selectedValue = val;
        break;
      }
    }
    // Fallback: select first available option
    if (!selectedValue) {
      for (const opt of options) {
        const val = await opt.getAttribute("value");
        if (val && val !== "") {
          selectedValue = val;
          break;
        }
      }
    }
    expect(selectedValue).toBeTruthy();
    await transactionSelect.selectOption(selectedValue!);

    // Step 6: Handle alignment dialogs and confirm the match
    page.on("dialog", async (dialog) => {
      await dialog.accept();
    });

    const confirmButton = page.locator(
      '[data-testid="match-modal-submit"]',
    );
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/reconciliation/data/match") && r.request().method() === "POST"),
      confirmButton.click(),
    ]);

    // Modal should close
    await expect(modal).not.toBeVisible({ timeout: 10_000 });

    // Step 7: Reload and verify the forecast is gone from unmatched list
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");

    const forecastRowAfter = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecastId}"])`,
    );
    await expect(forecastRowAfter).toHaveCount(0, { timeout: 5_000 });
  });
});
