import { test, expect } from "./fixtures";
import { createForecast, createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2630: last month, all reviewed, reads checked in on Check-in, Trends and Outlook; a new charge in it sends it back.

test.describe("A checked-in month (#2630)", () => {
  test("shows checked in everywhere, then goes back to review when a charge lands in it", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const account = "E2E Checked In Checking";
    expect((await page.request.post("/api/accounts", { data: { name: account, account_type: "cash" } })).ok()).toBeTruthy();
    const thisMonth = getCurrentMonth();
    const lastMonth = getPreviousMonth(thisMonth);
    const lastMonthName = new Date(`${lastMonth}-15T12:00:00`).toLocaleDateString("en-US", { month: "long" });
    const charge = await createTransaction(page, { date: `${lastMonth}-04`, account, description: "Corner shop", amount: -42.5, category: "Groceries" });
    const reviewed = await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", { data: { transaction_ids: [charge.id], month: lastMonth } });
    expect(reviewed.ok()).toBeTruthy();

    await page.goto("/days");
    const strip = page.getByTestId("checked-in-strip");
    await expect(strip).toContainText(`${lastMonthName} is all checked in.`);
    await expect(strip.getByRole("link", { name: `${lastMonthName} in review ›` })).toHaveAttribute("href", `/api/month/review?month=${lastMonth}`);

    await page.goto("/api/month");
    const column = page.locator(`th.month-col[data-month="${lastMonth}"]`);
    await expect(column.locator(".checked-in-mark")).toBeVisible();
    await expect(page.getByRole("columnheader", { name: /, checked in/ })).toHaveCount(1);
    await expect(column).toHaveAccessibleName(/, checked in/);
    await expect(page.getByTestId("month-side-by-side")).toContainText("A tick: checked in.");

    await page.goto("/years");
    if (lastMonth.slice(0, 4) === thisMonth.slice(0, 4)) {
      await expect(page.getByTestId("year-check-in")).toContainText("1 checked in");
    }

    await createTransaction(page, { date: `${lastMonth}-20`, account, description: "Late sync charge", amount: -9, category: "Groceries" });
    await page.goto("/days");
    await expect(page.getByTestId("days-month-header")).toBeVisible();
    await expect(page.getByTestId("checked-in-strip")).toHaveCount(0);
  });

  test("lists this month's unseen plan items as still coming", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createForecast(page, { category: "Streaming", amount: -15, frequency: "monthly", account_type: "cash", notes: "Netflix" });
    await page.goto(`/days?month=${getCurrentMonth()}&tab=review`);
    await expect(page.getByTestId("review-group-plan-items").getByRole("heading", { name: "Still coming" })).toBeVisible();
  });

  test("lists an ended month's unseen plan items as missed, not counted on the tab (#2677)", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createForecast(page, { category: "Streaming", amount: -15, frequency: "monthly", account_type: "cash", notes: "Netflix" });
    await page.goto(`/days?month=${getPreviousMonth(getCurrentMonth())}&tab=review`);
    await expect(page.getByTestId("review-group-plan-items").getByRole("heading", { name: "Missed" })).toBeVisible();
    await expect(page.getByTestId("days-tab-review-count")).toHaveCount(0);
  });
});
