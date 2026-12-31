import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1401: an inline Confirm leaves no count or list on Days behind what a reload shows.
const MONTH = getCurrentMonth();

test.describe("Needs Review - inline Confirm refreshes Days (#1401)", () => {
  test("the Needs Review count drops without a reload", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const category = `E2E-1401-${Date.now()}`;
    const description = `Landlord ${category}`;
    await createCategory(page, category);
    await createForecast(page, {
      category,
      amount: -120,
      frequency: "once",
      target_month: MONTH,
    });
    await createTransaction(page, {
      date: `${MONTH}-01`,
      description,
      amount: -120,
      category,
    });
    await createTransaction(page, {
      date: `${MONTH}-01`,
      description: `Unplanned ${category}`,
      amount: -9,
      category,
    });

    await page.goto(`/days?month=${MONTH}&tab=review`);
    await page.waitForLoadState("networkidle");
    const heading = page.locator("#needs-review-section .section-header h2").first();
    // The planned charge and its suggested match count once (#2311).
    await expect(heading).toContainText("(2 items)");

    const row = page.getByTestId("review-group-suggested").getByTestId("txn-row").filter({ hasText: description });
    await row.getByRole("button", { name: "Accept" }).click();

    await expect(heading).toContainText(/\(1 items?\)/);
    await expect(page.locator("#needs-review-section")).toContainText(`Unplanned ${category}`);
  });
});
