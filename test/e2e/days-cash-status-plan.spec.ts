import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  deleteForecast,
  deleteMatch,
  getCurrentMonth,
  getNextMonth,
  getPreviousMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// Days' Cash tiles: so far against the plan, then what is still to come (#2337). A closed month has nothing left to come (#2256).

const PLAN_INCOME = 4000;
const PLAN_EXPENSE = -1000;
const PAST_MONTH = getPreviousMonth();
const CURRENT_MONTH = getCurrentMonth();
const CATEGORY = `E2E-884-${Date.now()}`;
const EXPENSE_CATEGORY = `E2E-884-Expense-${Date.now()}`;

/** A figure's dollar amount with its sign. */
async function signedAmount(locator: Locator): Promise<number> {
  const text = await locator.innerText();
  const amount = Number(text.replace(/[^0-9.]/g, ""));
  return text.includes("-") ? -amount : amount;
}

const figure = (page: Page, cell: string) => page.getByTestId(`${cell}-open`);

async function openDays(page: Page, month: string) {
  await page.goto(`/days?month=${month}&tab=cash`);
  await page.waitForLoadState("networkidle");
}

test.describe("Days - Cash tiles", () => {
  const forecastIds: number[] = [];

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    // Plan revenue belongs under the seeded Income root; anything else lands in the expense bucket.
    await createCategory(page, CATEGORY, await incomeCategoryId(page));
    await createCategory(page, EXPENSE_CATEGORY);
  });

  test.afterEach(async ({ page }) => {
    for (const month of [PAST_MONTH, CURRENT_MONTH, getNextMonth()]) {
      const res = await page.request.get(`/api/reconciliation/data/${month}`);
      const { forecast_items } = (await res.json()).data;
      for (const item of forecast_items) {
        if (forecastIds.includes(item.forecast_id) && item.match_id) {
          await deleteMatch(page, item.match_id);
        }
      }
    }
    for (const id of forecastIds) await deleteForecast(page, id);
    forecastIds.length = 0;
  });

  test("a fully reconciled month shows its plan figures and nothing still to come", async ({ page }) => {
    // The worker DB is shared across specs, so read this plan's share, not the page's absolute total.
    const planShare = async (category: string) => {
      const res = await page.request.get(`/api/reconciliation/data/${PAST_MONTH}`);
      const { forecast_items } = (await res.json()).data;
      return forecast_items
        .filter((item: { category: string }) => item.category === category)
        .reduce(
          (sum: number, item: { forecasted_amount: number }) => sum + item.forecasted_amount,
          0,
        );
    };

    const income = await createForecast(page, {
      category: CATEGORY,
      amount: PLAN_INCOME,
      frequency: "once",
      target_month: PAST_MONTH,
      notes: `Plan income ${CATEGORY}`,
    });
    const expense = await createForecast(page, {
      category: EXPENSE_CATEGORY,
      amount: PLAN_EXPENSE,
      frequency: "once",
      target_month: PAST_MONTH,
      notes: `Plan expense ${CATEGORY}`,
    });
    forecastIds.push(income.id, expense.id);

    const incomeTx = await createTransaction(page, {
      date: `${PAST_MONTH}-05`,
      description: `Salary ${CATEGORY}`,
      amount: PLAN_INCOME,
      category: CATEGORY,
    });
    const expenseTx = await createTransaction(page, {
      date: `${PAST_MONTH}-06`,
      description: `Rent ${CATEGORY}`,
      amount: PLAN_EXPENSE,
      category: EXPENSE_CATEGORY,
    });
    await createMatch(page, { forecastItemId: income.id, transactionId: incomeTx.id });
    await createMatch(page, { forecastItemId: expense.id, transactionId: expenseTx.id });

    // Every plan item is matched, so nothing is left to come.
    expect(await planShare(CATEGORY)).toBe(PLAN_INCOME);
    expect(await planShare(EXPENSE_CATEGORY)).toBe(PLAN_EXPENSE);

    await openDays(page, PAST_MONTH);

    await expect.poll(async () => signedAmount(figure(page, "original-revenue"))).toBeGreaterThanOrEqual(PLAN_INCOME);
    await expect(figure(page, "original-revenue")).toContainText("planned");
    await expect(page.getByTestId("cash-tile-cash")).toContainText("Cash at month end");
    await expect(page.getByTestId("cash-status-section").locator(".cash-tile-to-come")).toHaveCount(0);
    await expect(page.getByTestId("projected-cash-card")).toHaveCount(0);
    await expect(figure(page, "planned-eom")).toBeVisible();
  });

  test("the current month lists each open plan item still to come and where the month ends (#2337)", async ({ page }) => {
    const openIncome = await createForecast(page, {
      category: CATEGORY,
      amount: PLAN_INCOME,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: `Open income ${CATEGORY}`,
    });
    const openExpense = await createForecast(page, {
      category: EXPENSE_CATEGORY,
      amount: PLAN_EXPENSE,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: `Open expense ${CATEGORY}`,
    });
    forecastIds.push(openIncome.id, openExpense.id);
    // One cash row gives the month a starting balance to plan from.
    await createTransaction(page, { date: `${CURRENT_MONTH}-01`, description: `Coffee ${CATEGORY}`, amount: -5 });

    await openDays(page, CURRENT_MONTH);

    const section = page.getByTestId("cash-status-section");
    await expect(page.getByTestId("cash-tile-in")).toContainText("Money in so far");
    await expect(page.getByTestId("cash-tile-out")).toContainText("Money out so far");
    await expect(page.getByTestId("cash-tile-cash")).toContainText("Cash now");
    await expect(page.getByTestId("remaining-revenue-card").getByTestId("cash-tile-item").filter({ hasText: `Open income ${CATEGORY}` })).toContainText("+$4,000.00");
    await expect(page.getByTestId("remaining-expense-card").getByTestId("cash-tile-item").filter({ hasText: `Open expense ${CATEGORY}` })).toContainText("-$1,000.00");
    await expect(section).not.toContainText(/days remaining|daily spend/i);

    // Month ends at today's cash plus what is still to come; the note sets it against the plan.
    const current = await signedAmount(figure(page, "current-cash"));
    const stillIn = await signedAmount(figure(page, "remaining-revenue"));
    const stillOut = await signedAmount(figure(page, "remaining-expense"));
    expect(await signedAmount(figure(page, "projected-eom"))).toBeCloseTo(current + stillIn + stillOut, 2);
    await expect(page.getByTestId("projected-cash-card")).toContainText(/(under|over) the plan of \$|On the plan of \$/);
    await expect(page.getByTestId("cash-tiles-sub")).toContainText(/Started .* at \$/);
  });

  test("lists five items still to come, and the rest open from + N more (#2337)", async ({ page }) => {
    for (let day = 1; day <= 6; day++) {
      const item = await createForecast(page, { category: EXPENSE_CATEGORY, amount: -10 * day, frequency: "once", target_month: CURRENT_MONTH, notes: `Bill ${day} ${CATEGORY}` });
      forecastIds.push(item.id);
    }

    await openDays(page, CURRENT_MONTH);

    const out = page.getByTestId("remaining-expense-card");
    await expect(out.getByTestId("cash-tile-item")).toHaveCount(5);
    const more = out.getByTestId("remaining-expense-more");
    await expect(more).toHaveText(/^\+ \d+ more$/);
    await withHtmxSwap(page, () => more.click());
    const dialog = page.getByRole("dialog", { name: "How it adds up" });
    await expect(dialog.getByTestId("cash-breakdown-plan").filter({ hasText: `Bill 6 ${CATEGORY}` })).toHaveCount(1);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the tiles stack in one column with no side scroll (#2337)", async ({ page }) => {
      await openDays(page, CURRENT_MONTH);

      const lefts = await page.locator(".cash-tile").evaluateAll((tiles) => new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().left))).size);
      expect(lefts).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  });

  test("a future month lists its whole plan still to come", async ({ page }) => {
    const planned = await createForecast(page, {
      category: CATEGORY,
      amount: PLAN_INCOME,
      frequency: "once",
      target_month: getNextMonth(),
      notes: `Plan income ${CATEGORY}`,
    });
    forecastIds.push(planned.id);

    await openDays(page, getNextMonth());

    await expect(page.getByTestId("cash-tile-cash")).toContainText("Cash today");
    await expect.poll(async () => signedAmount(figure(page, "remaining-revenue"))).toBeGreaterThanOrEqual(PLAN_INCOME);
  });

  test("a future month starts from the projected end of the month before (#679)", async ({ page }) => {
    const twoAhead = getNextMonth(getNextMonth());
    const starting = figure(page, "starting-cash");

    await openDays(page, twoAhead);
    await expect(page.getByTestId("cash-tiles-sub")).toContainText("projected");
    const before = await signedAmount(starting);

    // A plan item in the month between moves the starting balance by exactly its amount.
    const between = await createForecast(page, {
      category: CATEGORY,
      amount: PLAN_INCOME,
      frequency: "once",
      target_month: getNextMonth(),
      notes: `Between income ${CATEGORY}`,
    });
    forecastIds.push(between.id);

    await openDays(page, twoAhead);
    await expect.poll(async () => signedAmount(starting)).toBeCloseTo(before + PLAN_INCOME, 2);
  });
});
