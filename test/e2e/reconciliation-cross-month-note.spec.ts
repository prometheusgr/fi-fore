import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  deleteForecast,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

/** #1467: a paycheck matched to next month's plan explains the three-paycheck month on both months. */

const MONTH = "2025-05";
const NEXT = "2025-06";

test.describe("Reconciliation - match across a month edge", () => {
  const forecastIds: number[] = [];

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) await deleteForecast(page, id);
    forecastIds.length = 0;
  });

  async function seedThreePaychecks(page: Page): Promise<{ pay: string; payroll: string }> {
    const stamp = Date.now();
    const pay = `E2E-1467 Pay ${stamp}`;
    const payroll = `E2E-1467 Payroll ${stamp}`;
    await createCategory(page, pay, await incomeCategoryId(page));
    const plan = await createForecast(page, {
      category: pay,
      amount: 1000,
      frequency: "monthly",
      target_month: MONTH,
      end_month: NEXT,
      notes: `Paycheck ${stamp}`,
    });
    forecastIds.push(plan.id);
    const paychecks = [];
    for (const day of ["02", "16", "30"]) {
      paychecks.push(
        await createTransaction(page, { date: `${MONTH}-${day}`, description: payroll, amount: 1000, category: pay }),
      );
    }
    await createMatch(page, { forecastItemId: plan.id, transactionId: paychecks[0].id, forecastMonth: MONTH });
    await createMatch(page, { forecastItemId: plan.id, transactionId: paychecks[2].id, forecastMonth: NEXT });
    return { pay, payroll };
  }

  test("the month with three paychecks names the one counted toward next month", async ({ page }) => {
    const { payroll } = await seedThreePaychecks(page);

    await page.goto(`/api/reconciliation/${MONTH}`);

    const note = page.getByTestId("cross-month-note-income");
    await expect(note).toContainText("Matched across a month edge");
    await expect(note).toContainText(`${payroll} · May 30, 2025 · $1,000.00 — counts toward June 2025's plan`);
    await expect(page.getByTestId("cross-month-note-expenses")).toHaveCount(0);
  });

  test("the next month names the paycheck that paid its plan early, on Days too", async ({ page }) => {
    const { pay, payroll } = await seedThreePaychecks(page);

    await page.goto(`/api/reconciliation/${NEXT}`);
    await expect(page.getByTestId("cross-month-note-income")).toContainText(
      `${payroll} · May 30, 2025 · $1,000.00 — paid in May 2025, counted there`,
    );

    await page.goto(`/days?month=${NEXT}&tab=categories`);
    const income = page.getByTestId("category-income");
    await income.getByTestId("category-row").filter({ hasText: pay }).getByTestId("category-toggle").click();
    await expect(income.getByText("Paid by a May 30, 2025 transaction")).toBeVisible();
    await expect(page.getByTestId("cross-month-note-income")).toContainText("paid in May 2025, counted there");
  });

  test("Days marks the paycheck row with the month it counts toward", async ({ page }) => {
    const { pay } = await seedThreePaychecks(page);

    await page.goto(`/days?month=${MONTH}&tab=categories`);
    const income = page.getByTestId("category-income");
    await income.getByTestId("category-row").filter({ hasText: pay }).getByTestId("category-toggle").click();
    await expect(income.getByText("Matched to Jun 2025 plan")).toBeVisible();
  });
});
