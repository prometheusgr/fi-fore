import { test, expect } from "./fixtures";
import { createForecast, createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2631: a finished month, all its charges reviewed, opens its month in review from Trends and from Home.

test.describe("The month in review (#2631)", () => {
  test("opens from Trends' checked-in column and from Home's Last month card", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const account = "E2E Review Checking";
    expect((await page.request.post("/api/accounts", { data: { name: account, account_type: "cash" } })).ok()).toBeTruthy();
    const lastMonth = getPreviousMonth(getCurrentMonth());
    const lastMonthName = new Date(`${lastMonth}-15T12:00:00`).toLocaleDateString("en-US", { month: "long" });
    const charge = await createTransaction(page, { date: `${lastMonth}-04`, account, description: "Corner shop", amount: -42.5, category: "Groceries" });
    await createForecast(page, { category: "Streaming", amount: -15, frequency: "monthly", account_type: "cash", notes: "Netflix", target_month: lastMonth });
    const reviewed = await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", { data: { transaction_ids: [charge.id], month: lastMonth } });
    expect(reviewed.ok()).toBeTruthy();

    await page.goto("/api/month");
    await page.getByRole("link", { name: `${lastMonthName} in review` }).click();
    await expect(page).toHaveURL(new RegExp(`/api/month/review\\?month=${lastMonth}`));
    await expect(page.getByTestId("review-state")).toHaveText(`${lastMonthName} in review · all checked in`);
    await expect(page.getByTestId("review-headline")).toContainText(lastMonthName);
    await expect(page.getByTestId("review-missed").getByRole("rowheader", { name: /Netflix/ })).toBeVisible();

    await page.goto("/home");
    const card = page.getByTestId("home-last-month");
    await expect(card.getByRole("heading", { name: `${lastMonthName} in review` })).toBeVisible();
    await card.getByRole("link", { name: `${lastMonthName} in review ›` }).click();
    await expect(page).toHaveURL(new RegExp(`/api/month/review\\?month=${lastMonth}`));
    await expect(page.getByTestId("review-figure-spent")).toContainText("$43");
  });
});

// #2632: the household writes a note for the month on its review; it is there after a reload.
test.describe("The month in review's note (#2632)", () => {
  test("write a note, reload, see it; edit it; clear it", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const account = "E2E Note Checking";
    expect((await page.request.post("/api/accounts", { data: { name: account, account_type: "cash" } })).ok()).toBeTruthy();
    const lastMonth = getPreviousMonth(getCurrentMonth());
    const lastMonthName = new Date(`${lastMonth}-15T12:00:00`).toLocaleDateString("en-US", { month: "long" });
    const charge = await createTransaction(page, { date: `${lastMonth}-04`, account, description: "Corner shop", amount: -42.5, category: "Groceries" });
    const reviewed = await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", { data: { transaction_ids: [charge.id], month: lastMonth } });
    expect(reviewed.ok()).toBeTruthy();

    await page.goto(`/api/month/review?month=${lastMonth}`);
    const note = page.getByTestId("review-note");
    await expect(note).toContainText(`Add a note about ${lastMonthName}`);

    await note.getByRole("button", { name: "Add a note" }).click();
    await note.getByLabel(`Your note about ${lastMonthName}`).fill("Roof repair <b>paid</b> from savings");
    await note.getByRole("button", { name: "Save" }).click();
    await expect(note).toContainText("Roof repair <b>paid</b> from savings");

    await page.reload();
    await expect(page.getByTestId("review-note")).toContainText("Roof repair <b>paid</b> from savings");

    await page.getByTestId("review-note").getByRole("button", { name: "Edit" }).click();
    await page.getByLabel(`Your note about ${lastMonthName}`).fill("Roof repair, then gutters");
    await page.getByRole("button", { name: "Save" }).click();
    await page.reload();
    await expect(page.getByTestId("review-note")).toContainText("Roof repair, then gutters");

    await page.getByTestId("review-note").getByRole("button", { name: "Edit" }).click();
    await page.getByRole("button", { name: "Clear" }).click();
    await page.reload();
    await expect(page.getByTestId("review-note")).toContainText(`Add a note about ${lastMonthName}`);
  });
});
