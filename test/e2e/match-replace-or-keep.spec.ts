import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createMatch, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { openFindMatch } from "./helpers/needs-review";

const MONTH = getCurrentMonth();

async function seedLinkedPlanItem(page: Page, stamp: string) {
  const category = `E2E-2681 ${stamp}`;
  await createCategory(page, category);
  const forecast = await createForecast(page, { category, amount: -55, frequency: "monthly", notes: `Phone ${stamp}` });
  const wrong = await createTransaction(page, { date: `${MONTH}-01`, description: `Wrong charge ${stamp}`, amount: -40, category });
  const right = await createTransaction(page, { date: `${MONTH}-20`, description: `Phone bill ${stamp}`, amount: -55, category });
  await createMatch(page, { forecastItemId: forecast.id, transactionId: wrong.id, forecastMonth: MONTH });
  return { forecastId: forecast.id, wrongId: wrong.id, rightId: right.id, stamp };
}

async function pickPlanItemFor(page: Page, description: string, forecastId: number) {
  await page.goto(`/days?month=${MONTH}`);
  const row = page.locator("#needs-review-section .unmatched-transaction-row").filter({ hasText: description });
  await openFindMatch(row);
  const modal = page.getByTestId("match-modal");
  await modal.locator("#match-modal-select").selectOption(String(forecastId));
  await modal.getByTestId("match-modal-submit").click();
  const step = modal.getByTestId("match-modal-alignment");
  await expect(step).toBeVisible();
  return { modal, step };
}

async function linkedTransactionIds(page: Page): Promise<number[]> {
  const res = await page.request.get(`/api/reconciliation/data/${MONTH}`);
  const body = await res.json();
  return (body.data.transactions as { transaction_id: number; match_id?: number }[])
    .filter((t) => t.match_id != null)
    .map((t) => t.transaction_id);
}

async function submit(page: Page, modal: ReturnType<Page["getByTestId"]>) {
  const [request] = await Promise.all([
    page.waitForResponse((resp) => resp.url().endsWith("/api/reconciliation/data/match") && resp.request().method() === "POST"),
    modal.getByTestId("match-modal-submit").click(),
  ]);
  await expect(modal).toBeHidden();
  return request.request().postDataJSON();
}

test.describe("Replace or keep both on a plan item that already has a transaction (#2681)", () => {
  test("asks with the linked transaction named, Replace chosen, and Replace unlinks it", async ({ page }) => {
    const { forecastId, wrongId, rightId, stamp } = await seedLinkedPlanItem(page, `${Date.now()}`);
    const { modal, step } = await pickPlanItemFor(page, `Phone bill ${stamp}`, forecastId);

    const replace = step.getByLabel(new RegExp(`Replace Wrong charge ${stamp}`));
    await expect(replace).toBeChecked();
    await expect(replace).toBeFocused();
    await expect(step).toContainText("$40.00");
    await expect(step).toContainText(/keep both/i);

    expect(await submit(page, modal)).toMatchObject({ forecastItemId: forecastId, transactionId: rightId, replaceExisting: true });
    const linked = await linkedTransactionIds(page);
    expect(linked).toContain(rightId);
    expect(linked).not.toContain(wrongId);
  });

  test("unchecked keeps both transactions on the plan item", async ({ page }) => {
    const { forecastId, wrongId, rightId, stamp } = await seedLinkedPlanItem(page, `${Date.now()}`);
    const { modal, step } = await pickPlanItemFor(page, `Phone bill ${stamp}`, forecastId);

    await step.getByLabel(new RegExp(`Replace Wrong charge ${stamp}`)).uncheck();

    expect(await submit(page, modal)).toMatchObject({ replaceExisting: false });
    const linked = await linkedTransactionIds(page);
    expect(linked).toEqual(expect.arrayContaining([wrongId, rightId]));
  });
});
