import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  deleteForecast,
  getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

/**
 * E2E Test: Delayed Forecast Filtering in Days View
 *
 * This test verifies that when a forecast is delayed from the current month to a future month,
 * it is immediately removed from the "Needs Review" section of the reconciliation view.
 */

test.describe("Days View - Delayed Forecast Filtering", () => {
  const UNIQUE_CATEGORY = `E2E-Delay-${Date.now()}`;
  const CURRENT_MONTH = getCurrentMonth();
  const getNextMonth = (month: string): string => {
    const [year, monthNum] = month.split("-").map(Number);
    const next = new Date(year, monthNum, 1);
    return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
  };
  let forecastId: number;

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createCategory(page, UNIQUE_CATEGORY);

    const forecast = await createForecast(page, {
      category: UNIQUE_CATEGORY,
      amount: -150,
      frequency: "monthly",
      notes: "Test forecast for delay",
      account_type: "cash",
    });
    forecastId = forecast.id;
  });

  test.afterEach(async ({ page }) => {
    if (forecastId) {
      await deleteForecast(page, forecastId).catch(() => {});
    }
  });

  test("should remove forecast from needs review after delaying it", async ({
    page,
  }) => {
    await page.goto(`/days?month=${CURRENT_MONTH}&tab=review`);
    await page.waitForLoadState("networkidle");

    // Find the forecast row in flattened Needs Review table
    const forecastRow = page
      .locator(".unmatched-forecast-row")
      .filter({ hasText: UNIQUE_CATEGORY })
      .first();
    await expect(forecastRow).toBeVisible({ timeout: 5000 });

    // Open the Other menu first, then choose Delay
    const other = forecastRow.getByTestId("row-other");
    await expect(other).toBeVisible();
    await other.click();
    await forecastRow.getByRole("menuitem", { name: "Delay" }).click();

    // The delay form should appear
    const delayForm = forecastRow.locator(".delay-edit");
    await expect(delayForm).toBeVisible();

    // Fill in the delay form
    const monthInput = forecastRow.locator('input[type="month"]');
    const delayedMonth = getNextMonth(CURRENT_MONTH);
    await monthInput.fill(delayedMonth);

    const reasonInput = forecastRow.locator("input.delay-reason-input");
    await reasonInput.fill("Testing E2E delay functionality");

    // Click confirm delay button and wait for HTMX update to settle
    const confirmButton = forecastRow.locator('button:has-text("✓ Delay")');
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/delay") && r.request().method() === "POST"),
      page.waitForResponse((r) => r.url().includes("/days?") && r.request().method() === "GET"),
      confirmButton.click(),
    ]);
    await page.waitForLoadState("networkidle");

    // Re-query the row after HTMX settlement to avoid stale locator
    const updatedRow = page
      .locator(".unmatched-forecast-row")
      .filter({ hasText: UNIQUE_CATEGORY });
    await expect(updatedRow).toHaveCount(0, { timeout: 5000 });
  });

  test("delayed forecast appears in correct future month", async ({ page }) => {
    await page.goto(`/days?month=${CURRENT_MONTH}&tab=review`);
    await page.waitForLoadState("networkidle");

    // Find the forecast row in flattened Needs Review table
    const forecastRow = page
      .locator(".unmatched-forecast-row")
      .filter({ hasText: UNIQUE_CATEGORY })
      .first();
    await expect(forecastRow).toBeVisible({ timeout: 5000 });

    // Delay to next month
    const delayedMonth = getNextMonth(CURRENT_MONTH);
    await forecastRow.getByTestId("row-other").click();
    await forecastRow.getByRole("menuitem", { name: "Delay" }).click();
    await forecastRow.locator('input[type="month"]').fill(delayedMonth);
    await forecastRow
      .locator("input.delay-reason-input")
      .fill("Testing delay to future month");

    // Click confirm and wait for the UI to settle
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/delay") && r.request().method() === "POST"),
      page.waitForResponse((r) => r.url().includes("/days?") && r.request().method() === "GET"),
      forecastRow.locator('button:has-text("✓ Delay")').click(),
    ]);
    await page.waitForLoadState("networkidle");

    // Navigate to the delayed month
    await page.goto(`/days?month=${delayedMonth}&tab=review`, { waitUntil: "networkidle" });

    // A monthly forecast keeps its own occurrence there; the delayed one sits beside it (#447)
    const delayedMonthRows = page
      .locator(".unmatched-forecast-row")
      .filter({ hasText: UNIQUE_CATEGORY });
    await expect(delayedMonthRows).toHaveCount(2, {
      timeout: 5000,
    });
    await expect(delayedMonthRows.getByTestId("delayed-from-tag")).toHaveCount(1);
  });

  test("Cash Status forecast remaining drops delayed and cancelled forecasts", async ({
    page,
  }) => {
    const forecastRemaining = async () => {
      await page.goto(`/days?month=${CURRENT_MONTH}&tab=cash`, {
        waitUntil: "networkidle",
      });
      const text = await page.getByTestId("remaining-expense-open").innerText();
      const match = text.match(/(-?)\$([\d,.]+)/);
      return Number(`${match?.[1]}${match?.[2].replace(/,/g, "")}`);
    };
    const cancelled = await createForecast(page, {
      category: UNIQUE_CATEGORY,
      amount: -60,
      frequency: "monthly",
      account_type: "cash",
    });

    try {
      const before = await forecastRemaining();

      const delay = await page.request.post(
        `/api/forecast/items/${forecastId}/delay`,
        {
          data: {
            fromMonth: CURRENT_MONTH,
            toMonth: getNextMonth(CURRENT_MONTH),
          },
        },
      );
      expect(delay.ok()).toBe(true);
      const cancel = await page.request.post(
        `/api/forecast/items/${cancelled.id}/cancel`,
        { data: { month: CURRENT_MONTH, isPermanent: false } },
      );
      expect(cancel.ok()).toBe(true);

      expect(await forecastRemaining()).toBeCloseTo(before + 150 + 60, 2);
    } finally {
      await deleteForecast(page, cancelled.id).catch(() => {});
    }
  });
});
