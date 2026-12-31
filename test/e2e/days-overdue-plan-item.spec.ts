import { test, expect } from "./fixtures";
import {
  createForecast,
  createMatch,
  createTransaction,
  getCurrentMonth,
  getPreviousMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1891: a plan item past its due day with nothing matched says so in Cash Status, links to Needs Review, and a match clears it.

test.describe("Overdue plan item in Cash Status (#1891)", () => {
  test("Rent paid under Uncategorized reads overdue, still counted, until it is matched", async ({ page }) => {
    test.skip(new Date().getDate() === 1, "this month's due day is today, not past");
    await seedOnboardedHousehold(page);
    const account = "E2E Overdue Rent Checking";
    const created = await page.request.post("/api/accounts", { data: { name: account, account_type: "cash" } });
    expect(created.ok()).toBeTruthy();

    const thisMonth = getCurrentMonth();
    const lastMonth = getPreviousMonth(thisMonth);
    const rent = await createForecast(page, { category: "Rent", amount: -2000, frequency: "monthly", account_type: "cash", notes: "Oakwood rent" });
    const october = await createTransaction(page, { date: `${lastMonth}-01`, account, description: "Oakwood rent", amount: -2000, category: "Rent" });
    await createMatch(page, { forecastItemId: rent.id, transactionId: october.id, forecastMonth: lastMonth });
    const charge = await createTransaction(page, { date: `${thisMonth}-01`, account, description: "Oakwood Property Mgmt", amount: -2000 });

    await page.goto(`/days?month=${thisMonth}&tab=cash`);
    const line = page.getByTestId("overdue-plan-item");
    await expect(line).toHaveAttribute("data-overdue", "true");
    await expect(line).toHaveAttribute("data-date", `${thisMonth}-01`);
    await expect(line).toContainText("Oakwood rent $2,000.00 was due ");
    await expect(line).toContainText("; not matched yet.");
    await expect(page.getByTestId("overdue-plan-counted")).toHaveText("The projected month-end still counts it.");
    await expect(page.getByTestId("remaining-expense-card")).toContainText("-$2,000.00");

    await line.getByRole("link", { name: "Match it in Needs Review" }).click();
    await expect(page).toHaveURL(new RegExp(`/days\\?month=${thisMonth}&tab=review$`));
    await expect(page.locator("#needs-review-section")).toBeInViewport();

    await createMatch(page, { forecastItemId: rent.id, transactionId: charge.id, forecastMonth: thisMonth });
    await page.goto(`/days?month=${thisMonth}&tab=cash`);
    await expect(page.getByTestId("cash-status-section")).toBeVisible();
    await expect(page.getByTestId("overdue-plan-items")).toHaveCount(0);
    await expect(page.getByTestId("remaining-expense-card")).toContainText("$0.00");
  });
});
