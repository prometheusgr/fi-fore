import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createCategory, createForecast, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #1287: every figure on Days' Cash tiles opens the rows that make it, by click, Enter or tap; Escape closes it (#1264).

const RENT = "E2E-1287-Rent";

async function seedHousehold(page: Page) {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createCategory(page, RENT);
  const account = await page.request.post("/api/accounts", { data: { name: "Breakdown Checking", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createTransaction(page, { date: `${month}-01`, account: "Breakdown Checking", description: "Pay", amount: 3000, category: "Income" });
  await createTransaction(page, { date: `${month}-02`, account: "Breakdown Checking", description: "Flat rent", amount: -1200, category: RENT });
  await createForecast(page, { category: RENT, amount: -1500, frequency: "monthly", account_type: "cash", notes: "Rent plan" });
}

function dialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "How it adds up" });
}

async function openFigure(page: Page, section: Locator, cell: string, how: "click" | "enter") {
  const button = section.getByTestId(`${cell}-open`);
  await withHtmxSwap(page, async () => {
    if (how === "click") {
      await button.click();
    } else {
      await button.focus();
      await page.keyboard.press("Enter");
    }
  });
  await expect(dialog(page)).toBeVisible();
  return button;
}

test.describe("Cash tiles breakdown", () => {
  test.beforeEach(async ({ page }) => {
    await seedHousehold(page);
  });

  test("a click on Days' Money out lists the transaction behind it, totalling the tile", async ({ page }) => {
    await page.goto("/days?tab=cash");
    const section = page.getByTestId("cash-position-section");
    await expect(section.getByTestId("actual-expense-open")).toBeVisible();

    await openFigure(page, section, "actual-expense", "click");

    const breakdown = dialog(page).getByTestId("cash-breakdown");
    await expect(breakdown.getByTestId("cash-breakdown-transaction")).toHaveCount(1);
    await expect(breakdown).toContainText("Flat rent");
    await expect(breakdown.getByTestId("cash-breakdown-total")).toContainText((await section.getByTestId("actual-expense-open").innerText()).trim());
  });

  test("each dialog is titled with the words of the tile figure that opened it (#2400)", async ({ page }) => {
    await page.goto("/days?tab=cash");
    const section = page.getByTestId("cash-position-section");

    for (const [tileName, cell, title] of [["in", "actual-revenue", "Money in so far"], ["out", "actual-expense", "Money out so far"], ["cash", "current-cash", "Cash now"]]) {
      await expect(section.getByTestId(`cash-tile-${tileName}`).locator(".cash-tile-label")).toHaveText(title);
      await openFigure(page, section, cell, "click");
      await expect(dialog(page).locator(".cash-breakdown-cell strong")).toHaveText(title);
      await expect(dialog(page).getByTestId("cash-breakdown-total")).toContainText(title);
      await dialog(page).getByRole("button", { name: "Close" }).last().click();
      await expect(dialog(page)).toBeHidden();
    }
  });

  test("Current Cash says how each account's cash is figured (#1993)", async ({ page }) => {
    const created = await page.request.post("/api/accounts", { data: { name: "Statement Savings", account_type: "cash" } });
    const accountId = (await created.json()).data.accountId;
    const statement = await page.request.post("/api/statement-balances", {
      data: { account_id: accountId, statement_date: "2026-11-01", balance: 500 },
    });
    expect(statement.ok()).toBe(true);
    await page.goto("/days?tab=cash");
    const section = page.getByTestId("cash-position-section");

    await openFigure(page, section, "current-cash", "click");

    const sources = dialog(page).getByTestId("cash-account-source");
    await expect(sources).toHaveCount(2);
    await expect(sources.filter({ hasText: "From entries since your opening balance" })).toHaveCount(1);
    await expect(sources.filter({ hasText: "From your statement of Nov 1" })).toHaveCount(1);
  });

  test("Enter on a Days tile figure opens it; Escape closes it and focus returns to the figure", async ({ page }) => {
    await page.goto("/days?tab=cash");
    const section = page.getByTestId("cash-position-section");

    const button = await openFigure(page, section, "remaining-expense", "enter");

    await expect(dialog(page).getByTestId("cash-breakdown-plan")).toContainText("Rent plan");
    await expect(dialog(page).getByTestId("cash-breakdown-total")).toContainText("-$300.00");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(button).toBeFocused();
    await expect(page).toHaveURL(/\/days\?tab=cash$/);
  });

  test("Close and the overlay close it too, back on the figure", async ({ page }) => {
    await page.goto("/days?tab=cash");
    const section = page.getByTestId("cash-position-section");

    let button = await openFigure(page, section, "current-cash", "click");
    await dialog(page).getByRole("button", { name: "Close" }).last().click();
    await expect(dialog(page)).toBeHidden();
    await expect(button).toBeFocused();

    button = await openFigure(page, section, "starting-cash", "click");
    await page.getByTestId("cash-breakdown-modal").click({ position: { x: 5, y: 5 } });
    await expect(dialog(page)).toBeHidden();
    await expect(button).toBeFocused();
  });

  test("Actual Net names the rows behind its gap to the plan; a row's link lands on it in Days › Categories (#1288)", async ({ page }) => {
    await page.goto("/days?tab=cash");
    const section = page.getByTestId("cash-position-section");

    await openFigure(page, section, "actual-net", "click");

    const gap = dialog(page).getByTestId("cash-plan-gap");
    await expect(gap.getByTestId("cash-plan-gap-total")).toContainText("+$3,300.00");
    const unplanned = gap.locator('[data-testid="cash-plan-gap-group"][data-kind="unplanned"]');
    await expect(unplanned).toContainText("Pay");
    await expect(gap.locator('[data-testid="cash-plan-gap-group"][data-kind="off-amount"]')).toContainText("+$300.00");

    await Promise.all([page.waitForURL(/\/days\?month=\d{4}-\d{2}&tab=categories#item-t\d+$/), unplanned.getByRole("link", { name: "Pay" }).click()]);

    const linked = page.locator('[data-testid="category-item"][data-linked="true"]');
    await expect(linked).toBeVisible();
    await expect(linked).toContainText("Pay");
    await expect(linked).toBeFocused();
    await expect(dialog(page)).toBeHidden();
  });

  test("a breakdown that fails to load says so instead of Loading… for ever", async ({ page }) => {
    await page.route("**/api/cash-status/breakdown**", (route) =>
      route.fulfill({ status: 500, contentType: "text/html", body: '<div class="alert alert-error" data-testid="request-error">Something went wrong.</div>' }),
    );
    await page.goto("/days?tab=cash");
    const section = page.getByTestId("cash-position-section");

    await openFigure(page, section, "actual-revenue", "click");

    await expect(dialog(page).getByTestId("request-error")).toBeVisible();
    await expect(dialog(page).locator(".loading-placeholder")).toHaveCount(0);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test("a tap opens the figure's rows", async ({ page }) => {
      await page.goto("/days?tab=cash");
      const section = page.getByTestId("cash-position-section");
      const button = section.getByTestId("actual-revenue-open");
      await expect(button).toBeVisible();

      await withHtmxSwap(page, () => button.tap());

      await expect(dialog(page)).toBeVisible();
      await expect(dialog(page).getByTestId("cash-breakdown")).toContainText("Pay");
    });

    test("the gap to the plan fits the phone's width (#1288)", async ({ page }) => {
      await page.goto("/days?tab=cash");
      const section = page.getByTestId("cash-position-section");
      await expect(section.getByTestId("actual-net-open")).toBeVisible();

      await withHtmxSwap(page, () => section.getByTestId("actual-net-open").tap());

      const gap = dialog(page).getByTestId("cash-plan-gap");
      await expect(gap).toBeVisible();
      const overflow = await gap.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
});
