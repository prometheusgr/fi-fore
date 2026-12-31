import { test, expect } from "./fixtures";
import { chooseOther } from "./helpers/needs-review";
import {
  createCategory,
  createForecast,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
  getNextMonth,
  getPreviousMonth,
} from "./helpers/test-data";
import type { Page } from "@playwright/test";

/**
 * #447: a recurring forecast delayed into this month is its own occurrence
 * beside the month's own, with its own match slot.
 */

test.describe("Reconciliation - occurrence delayed into the month", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const PREVIOUS_MONTH = getPreviousMonth(CURRENT_MONTH);
  const NEXT_MONTH = getNextMonth(CURRENT_MONTH);
  const forecastIds: number[] = [];

  /** A forecast due last month, delayed into this one, on Days beside this month's own row */
  async function openDelayedIn(page: Page, name: string, amount: number) {
    const stamp = `${name}-${Date.now()}`;
    const category = `E2E-${stamp}`;
    await createCategory(page, category);
    const forecast = await createForecast(page, {
      category,
      amount,
      frequency: "monthly",
      target_month: PREVIOUS_MONTH,
      notes: `Bill ${stamp}`,
    });
    forecastIds.push(forecast.id);
    const delayed = await page.request.post(
      `/api/forecast/items/${forecast.id}/delay`,
      { data: { fromMonth: PREVIOUS_MONTH, toMonth: CURRENT_MONTH } },
    );
    expect(delayed.ok()).toBe(true);
    // Days opens only once the household has a transaction.
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-05`,
      description: `Coffee ${stamp}`,
      amount: -4,
      // Another category, so fi-fore suggests no match and both plan rows stay (#2338).
      category: "Uncategorized",
    });

    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");

    const rows = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecast.id}"])`,
    );
    await expect(rows).toHaveCount(2);
    return {
      forecastId: forecast.id,
      delayedRow: rows.filter({
        has: page.locator(`[data-occurrence-month="${PREVIOUS_MONTH}"]`),
      }),
      ownRow: rows.filter({ hasNot: page.locator("[data-occurrence-month]") }),
    };
  }

  async function occurrencesIn(page: Page, month: string, forecastId: number) {
    const response = await page.request.get(`/api/reconciliation/data/${month}`);
    const recon = (await response.json()).data;
    return recon.unmatched_forecasts
      .filter((f: { forecast_id: number }) => f.forecast_id === forecastId)
      .map((f: { delayed_from?: string }) => f.delayed_from ?? "own")
      .sort();
  }

  async function openCancel(row: ReturnType<Page["locator"]>) {
    await row.getByTestId("row-other").click();
    await row.getByRole("menuitem", { name: "Cancel" }).click();
  }

  async function confirmCancelOnlyThisOne(page: Page, row: ReturnType<Page["locator"]>) {
    page.once("dialog", (dialog) => dialog.accept());
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes("/cancel") && r.request().method() === "POST",
      ),
      row.locator('[data-action="confirm-cancel"]').click(),
    ]);
    await page.waitForLoadState("networkidle");
  }

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) {
      await deleteForecast(page, id);
    }
    forecastIds.length = 0;
  });

  test("matching the delayed-in row leaves the month's own row open", async ({
    page,
  }) => {
    const stamp = `delayed-in-${Date.now()}`;
    const category = `E2E-DelayedIn-${stamp}`;
    await createCategory(page, category);
    const forecast = await createForecast(page, {
      category,
      amount: -137,
      frequency: "monthly",
      target_month: PREVIOUS_MONTH,
      notes: `Rent ${stamp}`,
    });
    forecastIds.push(forecast.id);
    const delayed = await page.request.post(
      `/api/forecast/items/${forecast.id}/delay`,
      { data: { fromMonth: PREVIOUS_MONTH, toMonth: CURRENT_MONTH } },
    );
    expect(delayed.ok()).toBe(true);
    const transaction = await createTransaction(page, {
      date: `${CURRENT_MONTH}-05`,
      description: `Landlord ${stamp}`,
      // Unlike the plan line, so fi-fore suggests no match and both plan rows stay (#2338).
      amount: -60,
      category: "Uncategorized",
    });

    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");

    const rows = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecast.id}"])`,
    );
    const delayedRow = rows.filter({
      has: page.locator(`[data-occurrence-month="${PREVIOUS_MONTH}"]`),
    });
    const ownRow = rows.filter({
      hasNot: page.locator("[data-occurrence-month]"),
    });
    await expect(rows).toHaveCount(2);
    await expect(delayedRow.getByTestId("delayed-from-tag")).toContainText(
      "Delayed from",
    );
    await expect(delayedRow.getByTestId("row-other")).toHaveCount(1);

    await delayedRow.locator(".btn-find-match").click();
    const option = page
      .locator("#match-modal-select option")
      .filter({ hasText: `Landlord ${stamp}` });
    await expect(option).toHaveCount(1);
    await page.selectOption(
      "#match-modal-select",
      await option.getAttribute("value"),
    );
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/reconciliation/data/match") &&
          response.request().method() === "POST",
      ),
      page.locator('#match-modal [data-testid="match-modal-submit"]').click(),
    ]);
    await page.waitForLoadState("networkidle");

    await expect(delayedRow).toHaveCount(0);
    await expect(ownRow).toHaveCount(1);

    const response = await page.request.get(
      `/api/reconciliation/data/${CURRENT_MONTH}`,
    );
    const recon = (await response.json()).data;
    const occurrences = recon.forecast_items.filter(
      (f: { forecast_id: number }) => f.forecast_id === forecast.id,
    );
    const delayedItem = occurrences.find(
      (f: { delayed_from?: string }) => f.delayed_from === PREVIOUS_MONTH,
    );
    const ownItem = occurrences.find(
      (f: { delayed_from?: string }) => f.delayed_from === undefined,
    );
    expect(delayedItem.transaction_id).toBe(transaction.id);
    expect(ownItem.is_matched).toBe(false);
  });

  // #1004: each occurrence keeps its own review state.
  test("reviewing the delayed-in row leaves the month's own row in Needs Review", async ({
    page,
  }) => {
    const stamp = `review-occurrence-${Date.now()}`;
    const category = `E2E-ReviewOccurrence-${stamp}`;
    await createCategory(page, category);
    const forecast = await createForecast(page, {
      category,
      amount: -142,
      frequency: "monthly",
      target_month: PREVIOUS_MONTH,
      notes: `Gym ${stamp}`,
    });
    forecastIds.push(forecast.id);
    const delayed = await page.request.post(
      `/api/forecast/items/${forecast.id}/delay`,
      { data: { fromMonth: PREVIOUS_MONTH, toMonth: CURRENT_MONTH } },
    );
    expect(delayed.ok()).toBe(true);
    // Days opens only once the household has a transaction.
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-05`,
      description: `Coffee ${stamp}`,
      amount: -4,
      // Another category, so fi-fore suggests no match and both plan rows stay (#2338).
      category: "Uncategorized",
    });

    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");

    const rows = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecast.id}"])`,
    );
    const delayedRow = rows.filter({
      has: page.locator(`[data-occurrence-month="${PREVIOUS_MONTH}"]`),
    });
    const ownRow = rows.filter({
      hasNot: page.locator("[data-occurrence-month]"),
    });
    await expect(rows).toHaveCount(2);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/bulk-mark-reviewed")),
      chooseOther(delayedRow, "Mark as reviewed"),
    ]);

    await expect(delayedRow).toHaveCount(0);
    await expect(ownRow).toHaveCount(1);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/bulk-unmark-reviewed")),
      page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click(),
    ]);

    await expect(delayedRow).toHaveCount(1);
    await expect(ownRow).toHaveCount(1);
  });

  // #1006: Cancel and Delay on the delayed-in row act on that occurrence alone, and the reverse.
  test("cancelling the delayed-in row leaves the month's own row", async ({ page }) => {
    const { forecastId, delayedRow, ownRow } = await openDelayedIn(page, "cancel-delayed-in", -151);

    await openCancel(delayedRow);
    await expect(delayedRow.locator('input[value="all-future"]')).toHaveCount(0);
    await confirmCancelOnlyThisOne(page, delayedRow);

    await expect(delayedRow).toHaveCount(0);
    await expect(ownRow).toHaveCount(1);
    expect(await occurrencesIn(page, CURRENT_MONTH, forecastId)).toEqual(["own"]);
  });

  test("cancelling the month's own row leaves the delayed-in row", async ({ page }) => {
    const { forecastId, delayedRow, ownRow } = await openDelayedIn(page, "cancel-own", -152);

    await openCancel(ownRow);
    await confirmCancelOnlyThisOne(page, ownRow);

    await expect(ownRow).toHaveCount(0);
    await expect(delayedRow).toHaveCount(1);
    expect(await occurrencesIn(page, CURRENT_MONTH, forecastId)).toEqual([PREVIOUS_MONTH]);
  });

  test("delaying the delayed-in row again moves only it", async ({ page }) => {
    const { forecastId, delayedRow, ownRow } = await openDelayedIn(page, "redelay", -153);

    await delayedRow.getByTestId("row-other").click();
    await delayedRow.getByRole("menuitem", { name: "Delay" }).click();
    await delayedRow.locator(".delay-month-input").fill(NEXT_MONTH);
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes("/delay") && r.request().method() === "POST",
      ),
      delayedRow.locator('[data-action="confirm-delay"]').click(),
    ]);
    await page.waitForLoadState("networkidle");

    await expect(delayedRow).toHaveCount(0);
    await expect(ownRow).toHaveCount(1);
    expect(await occurrencesIn(page, NEXT_MONTH, forecastId)).toEqual([PREVIOUS_MONTH, "own"]);
  });
});
