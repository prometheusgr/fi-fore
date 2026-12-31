import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { planRowAction } from "./helpers/planItems";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getPreviousMonth } from "./helpers/test-data";

// Find Match is one createModal() dialog on Days › Needs Review and the Forecast page, and asks its alignment questions inside itself (#1546).

const MONTH = getCurrentMonth();
const PREV = getPreviousMonth(MONTH);

async function seedYearlyPaidLastMonth(page: Page, label: string) {
  const category = `E2E-${label}-${Date.now()}`;
  await createCategory(page, category);
  const forecast = await createForecast(page, { category, amount: -49.99, frequency: "yearly", target_month: MONTH, notes: `${label} renewal` });
  await createTransaction(page, { date: `${PREV}-15`, description: `${label.toUpperCase()} RENEWAL`, amount: -49.99, category });
  return { category, forecastId: forecast.id, description: `${label.toUpperCase()} RENEWAL` };
}

function browserDialogs(page: Page): string[] {
  const seen: string[] = [];
  page.on("dialog", (dialog) => {
    seen.push(dialog.message());
    void dialog.dismiss();
  });
  return seen;
}

async function expectClosesOnEscapeAndOverlay(page: Page, open: () => Promise<void>) {
  const modal = page.getByTestId("match-modal");
  await open();
  await expect(modal).toBeVisible();
  await expect(modal.getByRole("heading", { name: "Find Matching Transaction" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();

  await open();
  await expect(modal).toBeVisible();
  await modal.click({ position: { x: 5, y: 5 } });
  await expect(modal).toBeHidden();
}

async function pickLastMonthsTransaction(page: Page, description: string) {
  const modal = page.getByTestId("match-modal");
  await Promise.all([
    page.waitForResponse((resp) => resp.url().includes(`/data/${PREV}/available-matches`)),
    modal.getByTitle("Previous month").click(),
  ]);
  const select = modal.locator("#match-modal-select");
  const option = select.locator("option", { hasText: description });
  await expect(option).toHaveCount(1);
  await select.selectOption({ label: (await option.textContent())!.trim() });
}

async function answerAlignment(page: Page, moveMonth: boolean) {
  const modal = page.getByTestId("match-modal");
  await modal.getByTestId("match-modal-submit").click();
  const step = modal.getByTestId("match-modal-alignment");
  await expect(step).toBeVisible();
  await expect(modal.locator("#match-modal-select")).toBeHidden();
  const move = step.getByLabel(/Move this plan item/);
  await expect(move).toBeFocused();
  if (moveMonth) await move.check();
  const [request] = await Promise.all([
    page.waitForRequest((req) => req.url().endsWith("/api/reconciliation/data/match") && req.method() === "POST"),
    modal.getByTestId("match-modal-submit").click(),
  ]);
  await expect(modal).toBeHidden();
  return request.postDataJSON();
}

test.describe("Find Match dialog (#1546)", () => {
  test("Needs Review: closes on Escape and overlay, and asks to move the month inside the dialog", async ({ page }) => {
    const dialogs = browserDialogs(page);
    const { forecastId, description } = await seedYearlyPaidLastMonth(page, "NeedsReview");
    await page.goto(`/days?month=${MONTH}`);
    const row = page.locator(`.unmatched-forecast-row:has(input[data-forecast-id="${forecastId}"])`);
    const findMatch = row.locator(".btn-find-match");
    const open = async () => {
      await Promise.all([page.waitForResponse((resp) => resp.url().includes("/available-matches")), findMatch.click()]);
    };

    await expectClosesOnEscapeAndOverlay(page, open);
    await expect(findMatch).toBeFocused();

    await open();
    await pickLastMonthsTransaction(page, description);
    const body = await answerAlignment(page, true);

    expect(body).toMatchObject({ forecastItemId: forecastId, updateForecastMonth: true, updateAccountType: false });
    expect(dialogs).toEqual([]);
  });

  test("Forecast page: the same dialog, and a clear box keeps the forecast's month", async ({ page }) => {
    const dialogs = browserDialogs(page);
    const { category, forecastId, description } = await seedYearlyPaidLastMonth(page, "ForecastPage");
    await page.goto(`/api/forecasts?category=${encodeURIComponent(category)}`);
    const open = async () => {
      await Promise.all([
        page.waitForResponse((resp) => resp.url().includes("/available-matches")),
        planRowAction(page, "Find match", /ForecastPage renewal/),
      ]);
    };

    await expectClosesOnEscapeAndOverlay(page, open);

    await open();
    await pickLastMonthsTransaction(page, description);
    const body = await answerAlignment(page, false);

    expect(body).toMatchObject({ forecastItemId: forecastId, updateForecastMonth: false, updateAccountType: false });
    expect(dialogs).toEqual([]);
  });
});
