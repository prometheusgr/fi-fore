import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth } from "./helpers/test-data";

/**
 * #1185: the rule-saved notice says whether the category has a budget and offers to set one
 * (docs/REPEAT_MERCHANT_COVERAGE_SPEC.md).
 */

const MONTH = getCurrentMonth();
const MODAL = '[data-testid="category-budget-modal"]';

test.describe("Rule notice - category budget line", () => {
  async function seed(page: Page, label: string, opts: { budget?: boolean } = {}) {
    const stamp = `${label}-${Date.now()}`;
    const category = `E2E-1185 ${stamp}`;
    const description = `CHIPOTLE ${stamp}`;
    await createCategory(page, "Uncategorized");
    await createCategory(page, category);
    if (opts.budget) {
      await createForecast(page, {
        category,
        amount: -400,
        frequency: "monthly",
        target_month: MONTH,
        forecast_type: "category",
      });
    }
    for (let day = 1; day <= 3; day++) {
      await createTransaction(page, { date: `${MONTH}-0${day}`, description: `${description} 0${day}`, amount: -10 * day });
    }
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    return { category, description };
  }

  const reviewRows = (page: Page, description: string) =>
    page.locator("#needs-review-section .unmatched-transaction-row").filter({ hasText: description });

  async function saveRuleOnDays(page: Page, category: string, description: string) {
    await page.goto(`/days?month=${MONTH}`);
    await page.waitForLoadState("networkidle");
    const row = reviewRows(page, description).first();
    await row.getByTestId("transaction-category-button").click();
    const select = row.getByTestId("txn-row-select");
    await expect(select.locator(`option[value="${category}"]`)).toHaveCount(1);
    await select.selectOption(category);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.getByTestId("txn-row-save").click(),
    ]);
    await page.getByTestId("rule-offer-pattern").fill(description);
    await page.getByTestId("rule-offer-always").click();
    await expect(page.getByTestId("rule-notice")).toBeVisible();
  }

  test("no budget: says so, Set a budget opens the modal and Save covers the charges in place", async ({ page }) => {
    const { category, description } = await seed(page, "none");
    await saveRuleOnDays(page, category, description);

    await expect(page.getByTestId("rule-notice-budget")).toHaveText(
      `${category} has no budget, so these 2 still need review.`,
    );

    await page.getByTestId("rule-notice-set-budget").click();
    const modal = page.locator(MODAL);
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId("category-budget-category")).toContainText(category);

    await modal.getByTestId("category-budget-save").click();

    await expect(modal).toBeHidden();
    await expect(reviewRows(page, description)).toHaveCount(0);
  });

  test("budget set: says the charges count toward it, no button", async ({ page }) => {
    const { category, description } = await seed(page, "set", { budget: true });
    await saveRuleOnDays(page, category, description);

    await expect(page.getByTestId("rule-notice-budget")).toHaveText(
      `${category} has a $400.00/mo budget. These 2 charges count toward it; none need review.`,
    );
    await expect(page.getByTestId("rule-notice-set-budget")).toHaveCount(0);
  });

  test("Transactions page: Set a budget opens the modal and the list refreshes after Save", async ({ page }) => {
    const { category, description } = await seed(page, "txn");
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}&sortBy=date&sortOrder=ASC`);
    await page.waitForLoadState("networkidle");
    const row = page.getByTestId("txn-row").first();
    await row.locator('[data-testid="transaction-category-button"]').click();
    await row.locator('[data-testid="txn-row-select"]').selectOption(category);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.locator('[data-testid="txn-row-save"]').click(),
    ]);
    await page.getByTestId("rule-offer-always").click();

    await expect(page.getByTestId("rule-notice-budget")).toContainText(`${category} has no budget`);
    await page.getByTestId("rule-notice-set-budget").click();
    const modal = page.locator(MODAL);
    await expect(modal).toBeVisible();
    await expect(modal).toBeInViewport();

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-budget") && r.request().method() === "POST"),
      modal.getByTestId("category-budget-save").click(),
    ]);

    await expect(modal).toBeHidden();
    await expect(page.getByTestId("rule-refresh-error")).toHaveCount(0);
  });

  test("Categories Add a rule: the notice offers Set a budget and the rule line stays after Save (#2479)", async ({ page }) => {
    const { category, description } = await seed(page, "rules");
    await page.goto(`/api/categories?show=all&q=${encodeURIComponent(category)}`);
    const row = page.locator(`[data-testid="category-row"][data-category-name="${category}"]`);
    await row.getByRole("button", { name: `Other actions for ${category}` }).click();
    await row.getByRole("menuitem", { name: "Add a rule" }).click();
    await row.getByTestId("category-rule-pattern").fill(description);
    await row.getByTestId("category-picker-save").click();

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText(`${category} has no budget, so these 3 still need review.`);
    await notice.getByRole("button", { name: "Set a budget" }).click();
    const modal = page.locator(MODAL);
    await expect(modal).toBeVisible();
    await modal.getByTestId("category-budget-save").click();

    await expect(modal).toBeHidden();
    await expect(row.getByTestId("category-rule-line")).toContainText(description);
  });

  test("phone width: the line and button wrap inside the notice, no horizontal scroll", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const { category, description } = await seed(page, "phone");
    await saveRuleOnDays(page, category, description);

    const notice = page.getByTestId("rule-notice");
    const box = (await notice.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    await expect(page.getByTestId("rule-notice-set-budget")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });
});
