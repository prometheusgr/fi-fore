import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createMatch, createTransaction, getCurrentMonth, getPreviousMonth } from "./helpers/test-data";
import { reviewGroup } from "./helpers/needs-review";

// #1428: off-amount charges live in Needs Review; there is no separate To look at list.
test.describe("Needs Review - off-amount charges (#1428)", () => {
  const MONTH = getPreviousMonth();

  async function seed(page: Page): Promise<void> {
    const category = `E2E-OFF-${Date.now()}`;
    await createCategory(page, category);
    const electric = await createForecast(page, { category, amount: -110, frequency: "once", target_month: MONTH, notes: "Electric" });
    const paid = await createTransaction(page, { date: `${MONTH}-12`, description: `City Power ${category}`, amount: -148, category });
    await createMatch(page, { forecastItemId: electric.id, transactionId: paid.id, forecastMonth: MONTH });
  }

  async function open(page: Page): Promise<void> {
    await page.goto(`/days?month=${MONTH}`);
    await page.waitForLoadState("networkidle");
  }

  const heading = (page: Page) => page.locator("#needs-review-section .section-header h2").first();
  // Off its plan amount, one of Needs review's groups (#2338).
  const offAmountRow = (page: Page, text: string) => reviewGroup(page, "off-amount").getByTestId("txn-row").filter({ hasText: text });
  const electricRow = (page: Page) => offAmountRow(page, "Electric");

  test("lists the charge with its reason and counts it in the heading", async ({ page }) => {
    await seed(page);
    await open(page);

    await expect(page.getByTestId("attention-list")).toHaveCount(0);
    await expect(electricRow(page).locator(".txn-row-why")).toHaveText("Electric");
    const figures = electricRow(page).getByTestId("off-amount-figures");
    await expect(figures).toContainText("-$148.00");
    await expect(figures.locator(".off-amount-plan")).toHaveText("plan -$110.00");
    await expect(figures.locator(".off-amount-gap")).toHaveText("$38.00 over");
    await expect(heading(page)).toContainText("(1 items)");
  });

  test("Accept clears it, and Undo brings it back", async ({ page }) => {
    await seed(page);
    await open(page);

    await electricRow(page).getByRole("button", { name: "Accept $148.00" }).click();
    await expect(electricRow(page)).toHaveCount(0);
    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(electricRow(page)).toHaveCount(1);
  });

  test("the threshold set on Budget Rules applies on the next visit", async ({ page }) => {
    await seed(page);
    await page.goto("/budget-rules/config");
    await page.getByLabel("Off-amount threshold (%)").fill("50");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("surprise-settings-saved")).toBeVisible();

    await open(page);
    await expect(electricRow(page)).toHaveCount(0);
  });

  // #1330: a category budget whose month total runs off it joins the same group.
  test.describe("category budgets (#1330)", () => {
    async function seedBudget(page: Page): Promise<void> {
      const category = `E2E-BUD-${Date.now()}`;
      await createCategory(page, category);
      await createForecast(page, { category, amount: -500, frequency: "once", target_month: MONTH, forecast_type: "category", notes: "Groceries budget" });
      await createTransaction(page, { date: `${MONTH}-05`, description: `Market ${category}`, amount: -400, category });
      await createTransaction(page, { date: `${MONTH}-15`, description: `Deli ${category}`, amount: -212, category });
    }
    const budgetRow = (page: Page) => offAmountRow(page, "Groceries budget");

    test("lists the budget with its total, and Accept is undoable", async ({ page }) => {
      await seedBudget(page);
      await open(page);

      await expect(budgetRow(page)).toContainText("$612.00");
      await expect(budgetRow(page).locator(".txn-row-why")).toHaveCount(0);
      await expect(budgetRow(page).getByTestId("off-amount-figures")).toContainText("plan -$500.00$112.00 over");
      await budgetRow(page).getByRole("button", { name: "Accept $612.00" }).click();
      await expect(budgetRow(page)).toHaveCount(0);
      await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
      await expect(budgetRow(page)).toHaveCount(1);
    });

    // #2310: a running total below plan is not off until the month closes.
    test("leaves a running total below plan alone while the month is open", async ({ page }) => {
      const month = getCurrentMonth();
      const category = `E2E-RUN-${Date.now()}`;
      await createCategory(page, category);
      await createForecast(page, { category, amount: -500, frequency: "once", target_month: month, forecast_type: "category", notes: "Groceries budget" });
      await createTransaction(page, { date: `${month}-01`, description: `Market ${category}`, amount: -100, category });
      await page.goto(`/days?month=${month}`);
      await page.waitForLoadState("networkidle");

      await expect(budgetRow(page)).toHaveCount(0);
    });
  });
});
