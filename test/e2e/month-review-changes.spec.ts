import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2633: a checked-in month goes back to review when a late charge lands, and once checked in again its review says what changed.

test.describe("The month in review, rewritten (#2633)", () => {
  test("says what changed after a late charge is checked in", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const account = "E2E Changes Checking";
    expect((await page.request.post("/api/accounts", { data: { name: account, account_type: "cash" } })).ok()).toBeTruthy();
    const lastMonth = getPreviousMonth(getCurrentMonth());
    const lastMonthName = new Date(`${lastMonth}-15T12:00:00`).toLocaleDateString("en-US", { month: "long" });
    const stamp = Date.now();
    const insurance = `E2E-Ins-${stamp}`;
    await createCategory(page, insurance);
    const charge = await createTransaction(page, { date: `${lastMonth}-04`, account, description: "Corner shop", amount: -42.5, category: "Groceries" });
    await createForecast(page, { category: insurance, amount: -118, frequency: "once", account_type: "cash", notes: `Car insurance ${stamp}`, target_month: lastMonth });
    const reviewed = await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", { data: { transaction_ids: [charge.id], month: lastMonth } });
    expect(reviewed.ok()).toBeTruthy();

    await page.goto(`/api/month/review?month=${lastMonth}`);
    await expect(page.getByTestId("review-state")).toHaveText(`${lastMonthName} in review · all checked in`);
    await expect(page.getByTestId("review-missed").getByRole("rowheader", { name: new RegExp(`Car insurance ${stamp}`) })).toBeVisible();
    await expect(page.getByTestId("review-changes")).toHaveCount(0);

    await createTransaction(page, { date: `${lastMonth}-20`, account, description: `CAR INSURANCE ${stamp}`, amount: -118, category: insurance });
    await page.reload();
    await expect(page.getByTestId("review-state")).toContainText("being updated · 1 new to check in");
    await expect(page.getByTestId("review-changes")).toHaveCount(0);

    await page.getByTestId("review-state").getByRole("link", { name: `Check in ${lastMonthName} ›` }).click();
    const row = page.getByTestId("review-group-suggested").getByTestId("txn-row").filter({ hasText: `CAR INSURANCE ${stamp}` });
    await row.getByRole("button", { name: "Accept" }).click();
    await expect(page.getByTestId("txn-row").filter({ hasText: `CAR INSURANCE ${stamp}` })).toHaveCount(0);

    await page.goto(`/api/month/review?month=${lastMonth}`);
    await expect(page.getByTestId("review-state")).toHaveText(`${lastMonthName} in review · all checked in`);
    const changes = page.getByTestId("review-changes");
    await expect(changes.getByRole("heading", { name: /^What changed since / })).toBeVisible();
    await expect(changes).toContainText(`Car insurance ${stamp} arrived ($118.00), no longer missed`);
    await expect(changes).toContainText("Spent +$118");
    await expect(page.getByTestId("review-missed")).toContainText("Every planned charge came.");

    await page.reload();
    await expect(page.getByTestId("review-changes")).toContainText(`Car insurance ${stamp} arrived ($118.00), no longer missed`);
  });
});
