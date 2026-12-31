import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  getCurrentMonth,
  getNextMonth,
} from "./helpers/test-data";
import { openFindMatch } from "./helpers/needs-review";

const CURRENT_MONTH = getCurrentMonth();
const NEXT_MONTH = getNextMonth(CURRENT_MONTH);

async function seedMonthlyForecast(page: Page, stamp: string) {
  const category = `E2E-1452 ${stamp}`;
  await createCategory(page, category);
  const forecast = await createForecast(page, { category, amount: -142.1, frequency: "monthly", notes: `Verizon ${stamp}` });
  return { category, forecastId: forecast.id };
}

async function openMatchModalFor(page: Page, description: string) {
  await page.goto(`/days?month=${CURRENT_MONTH}`);
  const row = page.locator("#needs-review-section .unmatched-transaction-row").filter({ hasText: description });
  // Find Match leads only a row with no plan item yet (#2338).
  await openFindMatch(row);
  const modal = page.locator("#match-modal");
  await expect(modal).toBeVisible();
  return modal;
}

async function matchedForecastIds(page: Page, month: string): Promise<number[]> {
  const res = await page.request.get(`/api/reconciliation/data/${month}`);
  const body = await res.json();
  return (body.data.forecast_items as { forecast_id: number; is_matched: boolean }[]).filter((f) => f.is_matched).map((f) => f.forecast_id);
}

test.describe("Match modal: forecast month and already-matched warning (#1452)", () => {
  test.beforeEach(async ({ page }) => {
    page.on("dialog", (dialog) => dialog.accept());
  });

  test("states the forecast month before confirming and lands the match in the month browsed to", async ({ page }) => {
    const stamp = `${Date.now()}`;
    const { category, forecastId } = await seedMonthlyForecast(page, stamp);
    await createTransaction(page, { date: `${CURRENT_MONTH}-28`, description: `Verizon bill ${stamp}`, amount: -142.1, category });

    const modal = await openMatchModalFor(page, `Verizon bill ${stamp}`);
    const monthLine = modal.getByTestId("match-modal-forecast-month");
    await expect(monthLine).toContainText(/plan/i);
    const currentText = await monthLine.textContent();

    await modal.locator(".btn-modal-month-next").click();
    await expect(monthLine).not.toHaveText(currentText || "");
    await expect(monthLine).toContainText(new Date(`${NEXT_MONTH}-15T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" }));

    const select = modal.locator("#match-modal-select");
    await expect(select.locator(`option[value="${forecastId}"]`)).toHaveCount(1);
    await select.selectOption(String(forecastId));
    await modal.locator('[data-testid="match-modal-submit"]').click();
    await expect(modal).toBeHidden();

    await expect.poll(() => matchedForecastIds(page, NEXT_MONTH)).toContain(forecastId);
    expect(await matchedForecastIds(page, CURRENT_MONTH)).not.toContain(forecastId);
  });

  test("warns, without blocking, when the forecast already has a match that month", async ({ page }) => {
    const stamp = `${Date.now()}`;
    const { category, forecastId } = await seedMonthlyForecast(page, stamp);
    const first = await createTransaction(page, { date: `${CURRENT_MONTH}-01`, description: `Verizon first ${stamp}`, amount: -142.1, category });
    await createTransaction(page, { date: `${CURRENT_MONTH}-28`, description: `Verizon second ${stamp}`, amount: -142.1, category });
    await createMatch(page, { forecastItemId: forecastId, transactionId: first.id, forecastMonth: CURRENT_MONTH });

    const modal = await openMatchModalFor(page, `Verizon second ${stamp}`);
    const select = modal.locator("#match-modal-select");
    await select.selectOption(String(forecastId));

    const warning = modal.getByTestId("match-modal-warning");
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("already matched this month");
    await expect(warning).toContainText("$142.10");
    await expect(warning).toContainText(/ on [A-Z][a-z]{2} 1\.$/);
    await expect(modal.locator('[data-testid="match-modal-submit"]')).toBeEnabled();

    // Confirming asks Replace or keep both (#2681).
    await modal.locator('[data-testid="match-modal-submit"]').click();
    await expect(modal.getByTestId("match-modal-alignment")).toContainText(`Replace Verizon first ${stamp}`);
    await modal.locator('[data-testid="match-modal-submit"]').click();
    await expect(modal).toBeHidden();
  });
});
