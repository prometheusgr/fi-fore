import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

/** #1354: Days shows forecasted income in its own Income group in the Categories section. */

const MONTH = getCurrentMonth();
const VIEW = '[data-testid="category-view"]';
const INCOME = `${VIEW} [data-testid="category-income"]`;
const SPENDING = `${VIEW} table:not([data-testid="category-income"])`;

test.describe("Days - income in the Categories section", () => {
  const forecastIds: number[] = [];

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) await deleteForecast(page, id);
    forecastIds.length = 0;
  });

  async function seed(page: Page, label: string) {
    const stamp = `${label}-${Date.now()}`;
    const parentId = await incomeCategoryId(page);
    const pay = `E2E-1354 Pay ${stamp}`;
    const rent = `E2E-1354 Rent ${stamp}`;
    const spend = `E2E-1354 Spend ${stamp}`;
    await createCategory(page, pay, parentId);
    await createCategory(page, rent, parentId);
    await createCategory(page, spend);

    const payPlan = await createForecast(page, {
      category: pay,
      amount: 2000,
      frequency: "once",
      target_month: MONTH,
      notes: `Payroll plan ${stamp}`,
    });
    const rentPlan = await createForecast(page, {
      category: rent,
      amount: 900,
      frequency: "once",
      target_month: MONTH,
      notes: `Tenant ${stamp}`,
    });
    const spendPlan = await createForecast(page, {
      category: spend,
      amount: -150,
      frequency: "once",
      target_month: MONTH,
      notes: `Spend plan ${stamp}`,
    });
    forecastIds.push(payPlan.id, rentPlan.id, spendPlan.id);
    const payday = await createTransaction(page, {
      date: `${MONTH}-01`,
      description: `Payroll ${stamp}`,
      amount: 1800,
      category: pay,
    });
    await createMatch(page, { forecastItemId: payPlan.id, transactionId: payday.id });
    return { stamp, pay, rent, spend, rentPlan };
  }

  const incomeRow = (page: Page, category: string) =>
    page.locator(`${INCOME} [data-testid="category-row"]`).filter({ hasText: category });

  async function openDays(page: Page) {
    await page.goto(`/days?month=${MONTH}&tab=categories`);
    await page.waitForLoadState("networkidle");
  }

  test("shows an Income group beside the spending rows, with plan and what arrived", async ({ page }) => {
    const { pay, rent, spend } = await seed(page, "group");
    await openDays(page);

    const group = page.locator(INCOME);
    await expect(group.locator("caption")).toHaveText("Income");
    await expect(group.getByRole("columnheader", { name: "Arrived" })).toBeVisible();

    const payRow = incomeRow(page, pay);
    await expect(payRow.getByTestId("category-spent")).toHaveText("$1,800.00");
    await expect(payRow.getByTestId("category-plan")).toHaveText("$2,000.00");
    await expect(payRow.getByTestId("category-difference")).toContainText("$200.00 short");
    await expect(payRow.getByTestId("category-open")).toHaveText("✓ Reviewed");
    await expect(incomeRow(page, rent).getByTestId("category-open")).toHaveText("1 plan item open");

    await expect(page.locator(`${SPENDING} [data-testid="category-row"]`).filter({ hasText: spend })).toHaveCount(1);
    await expect(page.locator(`${SPENDING} [data-testid="category-row"]`).filter({ hasText: pay })).toHaveCount(0);
    await expect(page.locator(`${INCOME} [data-testid="category-row"]`).filter({ hasText: spend })).toHaveCount(0);
  });

  test("the section header says open income is there and jumps to the Income group (#1419)", async ({ page }) => {
    await seed(page, "note");
    await page.setViewportSize({ width: 390, height: 844 });
    await openDays(page);

    const note = page.locator(VIEW).getByTestId("category-income-open");
    await expect(note).toHaveText(/^\d+ income open$/);
    await note.click();
    await expect(page).toHaveURL(/#category-income-group$/);
    await expect(page.locator(INCOME)).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("an income line expands and marks reviewed like a spend line, keeping the group", async ({ page }) => {
    const { stamp, rent } = await seed(page, "review");
    await openDays(page);

    await incomeRow(page, rent).getByTestId("category-toggle").click();
    const line = page.locator(`${INCOME} [data-testid="category-item"]`).filter({ hasText: `Tenant ${stamp}` });
    await expect(line).toBeVisible();
    await expect(line).toHaveAttribute("data-status", "open");
    await expect(line).toContainText("$900.00");

    const refreshed = page.waitForResponse(
      (r) => r.url().includes("/api/category-view/") && r.url().includes("view=days"),
    );
    await line.getByRole("button", { name: "Mark reviewed" }).click();
    await refreshed;

    await expect(incomeRow(page, rent).getByTestId("category-open")).toHaveText("✓ Reviewed");
    await expect(line).toHaveAttribute("data-status", "reviewed");
  });

  test("the category picker moves an income line to another income category in place", async ({ page }) => {
    const { pay, rent, rentPlan } = await seed(page, "picker");
    await openDays(page);
    await incomeRow(page, rent).getByTestId("category-toggle").click();

    const button = page.locator(`${INCOME} [data-testid="forecast-category-button"][data-forecast-id="${rentPlan.id}"]`);
    await button.click();
    const picker = page.locator(`${VIEW} [data-testid="forecast-category-picker"]`);
    await picker.getByTestId("forecast-category-select").selectOption(pay);
    const refreshed = page.waitForResponse((r) => r.url().includes("/api/category-view/"));
    await picker.getByTestId("forecast-category-save").click();
    await refreshed;

    await expect(incomeRow(page, rent)).toHaveCount(0);
    await expect(incomeRow(page, pay).getByTestId("category-plan")).toHaveText("$2,900.00");
    await expect(button).toBeFocused();
  });

  test("controller lifecycle: no inline handlers in the group, and a re-init toggles once", async ({ page }) => {
    const { rent } = await seed(page, "lifecycle");
    await openDays(page);
    await expect(page.locator(`${INCOME} [onclick], ${INCOME} [onchange]`)).toHaveCount(0);

    await page.evaluate(() => document.dispatchEvent(new CustomEvent("htmx:afterSwap")));
    const toggle = incomeRow(page, rent).getByTestId("category-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  test.describe("at phone width", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the Income group stacks into two-line rows with no side scroll", async ({ page }) => {
      const { pay } = await seed(page, "phone");
      await openDays(page);

      const payRow = incomeRow(page, pay);
      await expect(payRow.locator(".category-row-summary")).toContainText(
        "of $2,000.00 plan · $200.00 short · 1 deposit",
      );
      await expect(payRow.getByTestId("category-spent")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
});
