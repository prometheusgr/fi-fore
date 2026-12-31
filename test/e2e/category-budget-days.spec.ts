import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";

import {
  createCategory,
  createForecast,
  createTransaction,
  categoryIdByName,
  getCurrentMonth,
  getNextMonth,
  getPreviousMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

/**
 * #1093: set, edit and remove a category budget on Days in two clicks, with a
 * seeded amount (docs/CATEGORY_FORECASTS_DAYS_SPEC.md).
 */

const MONTH = getCurrentMonth();
const VIEW = '[data-testid="category-view"]';
const MODAL = '[data-testid="category-budget-modal"]';

test.describe("Days - category budget", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  /** A category with one open $80 charge this month and no plan. */
  async function seedUnplanned(page: Page, label: string) {
    const category = `E2E-CBD-${label}-${Date.now()}`;
    await createCategory(page, category);
    const charge = await createTransaction(page, {
      date: `${MONTH}-05`,
      description: `Shop ${category}`,
      amount: -80,
      category,
    });
    return { category, charge };
  }

  /** A category under a $600 monthly budget with one $80 charge. */
  async function seedBudgeted(page: Page, label: string) {
    const category = `E2E-CBB-${label}-${Date.now()}`;
    await createCategory(page, category);
    const budget = await createForecast(page, {
      category,
      amount: -600,
      frequency: "monthly",
      target_month: MONTH,
      forecast_type: "category",
    });
    await createTransaction(page, {
      date: `${MONTH}-05`,
      description: `Shop ${category}`,
      amount: -80,
      category,
    });
    return { category, budget };
  }

  function row(page: Page, category: string) {
    return page.locator(`${VIEW} [data-testid="category-row"]`).filter({ hasText: category });
  }

  async function expand(page: Page, category: string) {
    const id = await row(page, category).getAttribute("data-category-id");
    await row(page, category).getByTestId("category-toggle").click();
    return {
      line: page.locator(
        `${VIEW} .category-budget-row[data-parent-id="${id}"] [data-testid="category-budget-line"]`,
      ),
      detail: page.locator(`${VIEW} [data-testid="category-detail"][data-category-id="${id}"]`),
    };
  }

  async function openDays(page: Page) {
    await page.goto(`/days?month=${MONTH}&tab=categories`);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() =>
      document.querySelector('[data-controller="days-tabs"]')?.setAttribute("data-e2e-marker", "kept"),
    );
  }

  const mainNotSwapped = (page: Page) =>
    expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(1);

  const sectionRefreshed = (page: Page) =>
    page.waitForResponse((r) => r.url().includes("/api/category-view/"));

  // Categories is its own tab (#2336); the Needs review count on its tab tracks the queue.
  const reviewCount = (page: Page) => page.getByTestId("days-tab-review-count");

  test("Set plan opens a seeded modal and Set budget covers the charges in place", async ({ page }) => {
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    const { category } = await seedUnplanned(page, "set");
    await openDays(page);
    await expect(reviewCount(page)).toBeVisible();
    const { detail } = await expand(page, category);
    await expect(detail).toBeVisible();

    await row(page, category).getByTestId("category-set-plan").click();
    const modal = page.locator(MODAL);
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId("category-budget-category")).toContainText(category);
    await expect(modal.getByTestId("category-budget-amount")).toHaveValue("80.00");
    await expect(modal.getByTestId("category-budget-amount")).toBeFocused();
    await expect(modal.getByTestId("category-budget-frequency")).toHaveValue("monthly");
    await expect(modal).toContainText("This month's spending so far");

    const refreshed = sectionRefreshed(page);
    await modal.getByTestId("category-budget-save").click();
    await refreshed;

    await expect(modal).toBeHidden();
    await expect(row(page, category).getByTestId("category-budget-marker")).toBeVisible();
    await expect(detail).toBeVisible();
    await expect(detail.locator('[data-status="covered"]')).toContainText("In budget");
    await expect(detail.locator('[data-status="covered"]').getByRole("button", { name: /Create plan item/i })).toBeVisible();
    await expect(reviewCount(page)).toHaveCount(0);
    await mainNotSwapped(page);
  });

  test("+ Set a budget seeds the 3-month average when nothing is spent this month", async ({ page }) => {
    const category = `E2E-CBA-${Date.now()}`;
    await createCategory(page, category);
    await createForecast(page, { category, amount: -50, frequency: "once", target_month: MONTH });
    let month = MONTH;
    for (const amount of [-90, -60, -150]) {
      month = getPreviousMonth(month);
      await createTransaction(page, { date: `${month}-10`, description: "Past", amount, category });
    }
    await openDays(page);

    const { line } = await expand(page, category);
    await line.getByTestId("category-set-budget").click();

    const modal = page.locator(MODAL);
    await expect(modal.getByTestId("category-budget-amount")).toHaveValue("100.00");
    await expect(modal).toContainText("Average of the last 3 months");
  });

  test("Edit pre-fills the modal and saves the new amount, row still expanded", async ({ page }) => {
    const { category } = await seedBudgeted(page, "edit");
    await openDays(page);
    const { line } = await expand(page, category);

    await line.getByTestId("category-budget-edit").click();
    const modal = page.locator(MODAL);
    await expect(modal).toContainText(`Edit the ${category} budget`);
    await expect(modal.getByTestId("category-budget-amount")).toHaveValue("600.00");
    await modal.getByTestId("category-budget-amount").fill("650");

    const refreshed = sectionRefreshed(page);
    await modal.getByTestId("category-budget-save").click();
    await refreshed;

    await expect(modal).toBeHidden();
    await expect(line).toBeVisible();
    await expect(line).toContainText("Budget: $650.00/mo");
    await mainNotSwapped(page);
  });

  test("Remove re-opens the covered charges and offers Undo instead of a confirm", async ({ page }) => {
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    const { category } = await seedBudgeted(page, "remove");
    await openDays(page);
    const { line, detail } = await expand(page, category);
    await expect(detail.locator('[data-status="covered"]')).toHaveCount(1);

    const refreshed = sectionRefreshed(page);
    await line.getByTestId("category-budget-remove").click();
    await refreshed;

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText(`Removed the ${category} budget. 1 charge needs review again.`);
    await expect(row(page, category).getByTestId("category-budget-marker")).toHaveCount(0);
    await expect(detail.locator('[data-status="open"]')).toContainText("No plan");
    await expect(reviewCount(page)).toBeVisible();
    await expect(line.getByTestId("category-set-budget")).toBeVisible();

    const restored = sectionRefreshed(page);
    await notice.getByRole("button", { name: "Undo" }).click();
    await restored;

    await expect(row(page, category).getByTestId("category-budget-marker")).toBeVisible();
    await expect(line).toContainText("Budget: $600.00/mo");
    await expect(reviewCount(page)).toHaveCount(0);
    await mainNotSwapped(page);
  });

  test("Undo brings back the same budget with its delay in another month (#1241)", async ({ page }) => {
    const { category, budget } = await seedBudgeted(page, "undo-links");
    const delayed = getNextMonth(MONTH);
    const delay = await page.request.post(`/api/forecast/items/${budget.id}/delay`, {
      data: { fromMonth: delayed, toMonth: getNextMonth(delayed), reason: "E2E trip" },
    });
    expect(delay.ok()).toBe(true);
    const delaysFrom = async () =>
      ((await (await page.request.get(`/api/forecast/delays/from/${delayed}`)).json()).data.delays as {
        forecast_id: number;
      }[]).filter((d) => d.forecast_id === budget.id);
    await openDays(page);
    const { line } = await expand(page, category);

    const refreshed = sectionRefreshed(page);
    await line.getByTestId("category-budget-remove").click();
    await refreshed;
    expect(await delaysFrom()).toHaveLength(0);

    const restored = sectionRefreshed(page);
    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await restored;

    await expect(line).toContainText("Budget: $600.00/mo");
    await expect(line.getByTestId("category-budget-remove")).toHaveAttribute("data-forecast-id", String(budget.id));
    expect(await delaysFrom()).toHaveLength(1);
  });

  test("Undo says why when the budget can't come back (#1241)", async ({ page }) => {
    const { category } = await seedBudgeted(page, "undo-refused");
    await openDays(page);
    const { line } = await expand(page, category);
    const refreshed = sectionRefreshed(page);
    await line.getByTestId("category-budget-remove").click();
    await refreshed;
    await createForecast(page, { category, amount: -400, frequency: "monthly", target_month: MONTH, forecast_type: "category" });

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();

    await expect(page.getByTestId("category-error")).toContainText(
      `${category} has a new budget since, so the removed one can't come back`,
    );
  });

  test("a failed save shows the error inside the modal and keeps the values", async ({ page }) => {
    const { category } = await seedUnplanned(page, "error");
    await openDays(page);
    await page.route("**/api/category-budget", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 500, contentType: "application/json", body: '{"success":false}' })
        : route.continue(),
    );

    await row(page, category).getByTestId("category-set-plan").click();
    const modal = page.locator(MODAL);
    await modal.getByTestId("category-budget-amount").fill("123.45");
    await modal.getByTestId("category-budget-notes").fill("Weekly shop");
    await modal.getByTestId("category-budget-save").click();

    const alert = modal.locator(".alert-error");
    await expect(alert).toHaveText("Couldn't set the budget. Try again.");
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId("category-budget-amount")).toHaveValue("123.45");
    await expect(modal.getByTestId("category-budget-notes")).toHaveValue("Weekly shop");
    await expect(row(page, category).getByTestId("category-budget-marker")).toHaveCount(0);
  });

  test("a refused save shows the server's reason inside the modal (#2556)", async ({ page }) => {
    const { category } = await seedUnplanned(page, "refused");
    await openDays(page);
    const reason = "Lowering Food, other by this amount leaves nothing; keep it or lower it on its own";
    await page.route("**/api/category-budget", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 400,
            contentType: "application/json",
            body: JSON.stringify({ success: false, error: { message: reason, code: "VALIDATION_ERROR" } }),
          })
        : route.continue(),
    );

    await row(page, category).getByTestId("category-set-plan").click();
    const modal = page.locator(MODAL);
    await modal.getByTestId("category-budget-save").click();

    await expect(modal.locator(".alert-error")).toHaveText(reason);
    await expect(modal).toBeVisible();
  });

  test("an empty amount is refused in the modal without a request", async ({ page }) => {
    const { category } = await seedUnplanned(page, "empty");
    await openDays(page);
    let posted = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/category-budget") && r.method() === "POST") posted += 1;
    });

    await row(page, category).getByTestId("category-set-plan").click();
    const modal = page.locator(MODAL);
    await modal.getByTestId("category-budget-amount").fill("");
    await modal.getByTestId("category-budget-save").click();

    await expect(modal.locator(".alert-error")).toHaveText("Enter an amount above zero.");
    expect(posted).toBe(0);
  });

  test("Cancel and Escape close the modal without saving", async ({ page }) => {
    const { category } = await seedUnplanned(page, "cancel");
    await openDays(page);
    const modal = page.locator(MODAL);

    await row(page, category).getByTestId("category-set-plan").click();
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(modal).toBeHidden();

    await row(page, category).getByTestId("category-set-plan").click();
    await expect(modal).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await expect(row(page, category).getByTestId("category-budget-marker")).toHaveCount(0);
  });

  test("after an HTMX swap of #main, Set plan still opens one modal and saves once", async ({ page }) => {
    const { category } = await seedUnplanned(page, "swap");
    await openDays(page);
    await page.evaluate(() =>
      document.querySelector('[data-controller="days-tabs"]')?.setAttribute("data-e2e-marker", "kept"),
    );
    await page.evaluate(() => {
      (window as unknown as AppWindow).ReconciliationController.reloadView();
    });
    await expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(0);

    let posted = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/category-budget") && r.method() === "POST") posted += 1;
    });
    await row(page, category).getByTestId("category-set-plan").click();
    await expect(page.locator(MODAL)).toHaveCount(1);
    const refreshed = sectionRefreshed(page);
    await page.locator(MODAL).getByTestId("category-budget-save").click();
    await refreshed;

    expect(posted).toBe(1);
    await expect(row(page, category).getByTestId("category-budget-marker")).toBeVisible();
  });

  test("a subcategory budget can come out of its parent's, and the parent row adds its parts (#2556)", async ({ page }) => {
    const stamp = Date.now();
    const parent = `E2E-NBP-${stamp}`;
    const child = `E2E-NBC-${stamp}`;
    await createCategory(page, parent);
    await createCategory(page, child, await categoryIdByName(page, parent));
    await createForecast(page, {
      category: parent,
      amount: -400,
      frequency: "monthly",
      target_month: MONTH,
      forecast_type: "category",
    });
    await createTransaction(page, { date: `${MONTH}-05`, description: `Shop ${child}`, amount: -80, category: child });
    await openDays(page);
    const { line } = await expand(page, parent);
    await expect(line).toContainText("Budget: $400.00/mo");

    await row(page, child).getByTestId("category-set-plan").click();
    const modal = page.locator(MODAL);
    const choice = modal.getByTestId("category-budget-parent");
    await expect(choice).toContainText(`${parent}, other`);
    await expect(choice.getByLabel("Keep it at $400.00/mo")).toBeChecked();
    await modal.getByTestId("category-budget-amount").fill("150");
    await choice.getByLabel(`Lower it by ${child}'s amount`).check();

    const refreshed = sectionRefreshed(page);
    await modal.getByTestId("category-budget-save").click();
    await refreshed;

    await expect(modal).toBeHidden();
    const parentId = await row(page, parent).getAttribute("data-category-id");
    const parentLine = page.locator(
      `${VIEW} .category-budget-row[data-parent-id="${parentId}"] [data-testid="category-budget-line"]`,
    );
    await expect(parentLine).toContainText(`${parent}, other: $250.00/mo · ${child} has its own budget`);
    await expect(row(page, parent).getByTestId("category-plan")).toContainText("$400.00");
    await expect(row(page, child).getByTestId("category-plan")).toContainText("$150.00");
  });

  test("removing a subcategory budget offers to give its amount back to the parent (#2563)", async ({ page }) => {
    const stamp = Date.now();
    const parent = `E2E-GBP-${stamp}`;
    const child = `E2E-GBC-${stamp}`;
    await createCategory(page, parent);
    await createCategory(page, child, await categoryIdByName(page, parent));
    await createForecast(page, { category: parent, amount: -250, frequency: "monthly", target_month: MONTH, forecast_type: "category" });
    await createForecast(page, { category: child, amount: -150, frequency: "monthly", target_month: MONTH, forecast_type: "category" });
    await openDays(page);
    const parentId = await row(page, parent).getAttribute("data-category-id");
    const parentLine = page.locator(
      `${VIEW} .category-budget-row[data-parent-id="${parentId}"] [data-testid="category-budget-line"]`,
    );
    await expand(page, parent);
    const { line } = await expand(page, child);

    let refreshed = sectionRefreshed(page);
    await line.getByTestId("category-budget-remove").click();
    await refreshed;

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText(`Removed the ${child} budget.`);
    await expect(parentLine).toContainText("$250.00/mo");

    refreshed = sectionRefreshed(page);
    await notice.getByRole("button", { name: `Raise ${parent}, other by $150.00` }).click();
    await refreshed;

    await expect(parentLine).toContainText("Budget: $400.00/mo");
    const raised = page.getByTestId("undo-notice");
    await expect(raised).toContainText(`raised ${parent}, other to $400.00/mo`);

    refreshed = sectionRefreshed(page);
    await raised.getByRole("button", { name: "Undo" }).click();
    await refreshed;

    await expect(parentLine).toContainText("$250.00/mo");
    await expect(row(page, child).getByTestId("category-budget-marker")).toBeVisible();
    await mainNotSwapped(page);
  });
});
