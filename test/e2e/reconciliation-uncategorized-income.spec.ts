import { test, expect } from "./fixtures";
import { createTransaction, seedOnboardedHousehold } from "./helpers/test-data";

/** #1484/#1501: an uncategorized deposit is money in, so every Income total counts it and says so. */

const MONTH = "2025-03";

test("Income counts an uncategorized deposit and names the amount", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await createTransaction(page, { date: `${MONTH}-15`, description: `Payroll ${Date.now()}`, amount: 3100.98 });

  await page.goto(`/api/reconciliation/${MONTH}`);

  const income = page.locator(".summary-card").filter({ has: page.getByRole("heading", { name: "Income" }) });
  await expect(income.getByTestId("income-uncategorized")).toHaveText("Includes $3,100.98 uncategorized");
  await expect(income.locator(".summary-value")).toHaveText("$3,100.98");
});

test("Days lists an uncategorized deposit under income, not as negative spending (#1501)", async ({ page }) => {
  await seedOnboardedHousehold(page);
  const description = `Payroll ${Date.now()}`;
  await createTransaction(page, { date: `${MONTH}-15`, description, amount: 3100.98 });

  await page.goto(`/days?month=${MONTH}&tab=categories`);

  const view = page.getByTestId("category-view");
  await expect(view.getByTestId("category-income-total")).toContainText("$3,100.98");
  await expect(view.locator('table:not([data-testid="category-income"])')).toHaveCount(0);
});
