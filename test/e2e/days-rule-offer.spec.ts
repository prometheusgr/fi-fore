import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";

/**
 * #692: the Always categorize offer on Days is the shared one (#538, #768), and it works
 * with the in-place row update (#691): saving, confirming and undoing never swap #main.
 */

const MONTH = getCurrentMonth();

test.describe("Days - Always categorize offer (#692)", () => {
  async function seed(page: Page, label: string, rows = 3) {
    const stamp = `${label}-${Date.now()}`;
    const oldCategory = "Uncategorized";
    const newCategory = `E2E-692 New ${stamp}`;
    const description = `VONS #2103 ${stamp}`;
    await createCategory(page, oldCategory);
    await createCategory(page, newCategory);
    for (let day = 1; day <= rows; day++) {
      await createTransaction(page, {
        date: `${MONTH}-0${day}`,
        description: `${description} 0${day}`,
        amount: -10 * day,
      });
    }
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    await page.goto(`/days?month=${MONTH}`);
    await page.waitForLoadState("networkidle");
    // A swap of #main re-renders the tab bar and drops this mark; an in-place refresh keeps it.
    await page.locator('[data-controller="days-tabs"]').evaluate((el) => el.setAttribute("data-e2e-kept", "yes"));
    return { oldCategory, newCategory, description };
  }

  const reviewRows = (page: Page, description: string) =>
    page.locator("#needs-review-section .unmatched-transaction-row").filter({ hasText: description });

  // This test's rows showing one category; Needs review no longer groups by category (#2338).
  const rowsIn = (page: Page, category: string, description: string) =>
    reviewRows(page, description).filter({
      has: page.locator('[data-fact="category"] .txn-row-value').getByText(category, { exact: true }),
    });

  async function changeCategory(page: Page, description: string, category: string) {
    const row = reviewRows(page, description).first();
    await row.getByTestId("transaction-category-button").click();
    const select = row.getByTestId("txn-row-select");
    await expect(select.locator(`option[value="${category}"]`)).toHaveCount(1);
    await select.selectOption(category);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.getByTestId("txn-row-save").click(),
    ]);
  }

  const kept = (page: Page) => expect(page.locator('[data-controller="days-tabs"]')).toHaveAttribute("data-e2e-kept", "yes");

  test("offer shows the count and bucket phrase; Always do this and Undo update rows in place", async ({
    page,
  }) => {
    const { oldCategory, newCategory, description } = await seed(page, "always");
    await changeCategory(page, description, newCategory);

    await expect(page.getByTestId("rule-offer-count")).toHaveText("2 other transactions will change.");
    await expect(page.getByTestId("rule-offer-bucket")).toHaveText(
      new RegExp(`^${newCategory} counts toward (Needs|Wants|Savings) assumed$`),
    );

    await page.getByTestId("rule-offer-pattern").fill(description);
    await page.getByTestId("rule-offer-always").click();
    await expect(page.getByTestId("rule-notice")).toContainText("Rule saved. 2 changed.");
    await expect(rowsIn(page, newCategory, description)).toHaveCount(3);
    await expect(rowsIn(page, oldCategory, description)).toHaveCount(0);
    await kept(page);

    await page.getByTestId("rule-notice-undo").click();
    await expect(page.getByTestId("rule-notice")).toHaveText(`Rule undone. 2 back to ${oldCategory}.`);
    await expect(rowsIn(page, oldCategory, description)).toHaveCount(2);
    await expect(rowsIn(page, newCategory, description)).toHaveCount(1);
    await kept(page);
  });

  test("Just this one changes only that row", async ({ page }) => {
    const { oldCategory, newCategory, description } = await seed(page, "once");
    await changeCategory(page, description, newCategory);

    await page.getByTestId("rule-offer-once").click();
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
    await expect(page.getByTestId("rule-notice")).toHaveCount(0);
    await expect(rowsIn(page, newCategory, description)).toHaveCount(1);
    await expect(rowsIn(page, oldCategory, description)).toHaveCount(2);
    await kept(page);
  });

  test("no offer when the new category is Uncategorized", async ({ page }) => {
    const { newCategory, description } = await seed(page, "uncat");
    await changeCategory(page, description, newCategory);
    await page.getByTestId("rule-offer-once").click();

    const row = rowsIn(page, newCategory, description).first();
    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-select").selectOption("Uncategorized");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.getByTestId("txn-row-save").click(),
    ]);
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test("no offer for a blank description", async ({ page }) => {
    const stamp = `blank-${Date.now()}`;
    const category = `E2E-692 Blank ${stamp}`;
    await createCategory(page, category);
    const { id } = await createTransaction(page, { date: `${MONTH}-04`, description: " ", amount: -7 });
    await page.request.patch(`/api/transactions/${id}/category`, { data: { category } });
    const offer = await page.request.get(`/api/category-rules/offer?transactionId=${id}`);
    expect(await offer.text()).toBe("");
  });
});
