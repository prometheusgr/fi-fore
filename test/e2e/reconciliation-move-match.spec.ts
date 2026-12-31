import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFindMatch } from "./helpers/needs-review";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
} from "./helpers/test-data";
import { suggestedRow } from "./helpers/needs-review";

/**
 * #510: a transaction matches one forecast. Confirming a second forecast for
 * the same transaction moves the match, says which forecast lost it, and Undo
 * puts the original match back.
 */

test.describe("Reconciliation - moving a transaction's match", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const forecastIds: number[] = [];

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) {
      await deleteForecast(page, id);
    }
    forecastIds.length = 0;
  });

  async function seed(page: Page, label: string) {
    const stamp = `${label}-${Date.now()}`;
    const category = `E2E-Move-${stamp}`;
    const description = `ACME paycheck ${stamp}`;

    await createCategory(page, category);
    const first = await createForecast(page, {
      category,
      amount: -120,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: description,
    });
    const second = await createForecast(page, {
      category,
      amount: -120,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: `${description} second`,
    });
    forecastIds.push(first.id, second.id);
    const transaction = await createTransaction(page, {
      date: `${CURRENT_MONTH}-05`,
      description,
      amount: -120,
      category,
    });

    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");
    return { first, second, transaction, description };
  }

  const forecastRow = (page: Page, id: number) =>
    page.locator(`.unmatched-forecast-row:has(input[data-forecast-id="${id}"])`);

  test("confirming removes the transaction from other forecasts' suggestions", async ({
    page,
  }) => {
    const { first, second } = await seed(page, "suggestions");
    // The best plan line claims the charge's row; the other still offers it (#2338).
    const firstRow = suggestedRow(page, first.id);
    const secondRow = forecastRow(page, second.id);

    await expect(firstRow.locator(".btn-confirm-inline")).toBeVisible();
    await expect(secondRow.locator(".btn-confirm-inline")).toBeVisible();

    await firstRow.locator(".btn-confirm-inline").click();

    await expect(firstRow).toHaveCount(0);
    await expect(secondRow.locator(".btn-confirm-inline")).toHaveCount(0);
    await expect(secondRow.getByTestId("txn-row-match")).toHaveText("No match yet");
  });

  test("a second match moves the transaction and Undo restores it", async ({
    page,
  }) => {
    const { first, second, transaction, description } = await seed(
      page,
      "move",
    );
    const firstRow = forecastRow(page, first.id);
    const secondRow = forecastRow(page, second.id);

    // Open the modal before the transaction is taken, as a second tab would.
    await openFindMatch(secondRow);
    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible();
    const option = page
      .locator("#match-modal-select option")
      .filter({ hasText: description });
    await expect(option).toHaveCount(1);
    await page.selectOption("#match-modal-select", await option.getAttribute("value"));

    await createMatch(page, {
      forecastItemId: first.id,
      transactionId: transaction.id,
    });

    const reloaded = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        response.url().includes(`/days?month=${CURRENT_MONTH}`),
    );
    await modal.locator('[data-testid="match-modal-submit"]').click();
    await reloaded;
    await page.waitForLoadState("networkidle");

    const notice = page.getByTestId("match-moved-notice");
    await expect(notice).toContainText(`Moved from ${description}`);
    await expect(firstRow).toHaveCount(1);
    await expect(secondRow).toHaveCount(0);

    await notice.getByRole("button", { name: "Undo" }).click();
    await expect(firstRow).toHaveCount(0);
    await expect(secondRow).toHaveCount(1);

    const response = await page.request.get(
      `/api/reconciliation/data/${CURRENT_MONTH}`,
    );
    const recon = (await response.json()).data;
    const forecastFor = (id: number) =>
      recon.forecast_items.find(
        (forecast: { forecast_id: number }) => forecast.forecast_id === id,
      );
    expect(forecastFor(first.id).transaction_id).toBe(transaction.id);
    expect(forecastFor(second.id).is_matched).toBe(false);
  });
});
