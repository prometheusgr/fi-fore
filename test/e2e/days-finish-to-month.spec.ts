import { test, expect } from "./fixtures";
import {
  createForecast,
  createMatch,
  createTransaction,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// A month no other spec seeds, so the shared worker DB leaves nothing else to review in it.
const MONTH = "2031-03";

test.describe("Days - finish to the month view (#855)", () => {
  test("a fully reviewed month offers a way on to the month-over-month graph", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const category = `E2E-FINISH-${Date.now()}`;
    const forecast = await createForecast(page, {
      category,
      amount: -100,
      frequency: "once",
      target_month: MONTH,
    });
    const transaction = await createTransaction(page, {
      date: `${MONTH}-05`,
      description: `Bill ${category}`,
      amount: -100,
      category,
    });
    await createMatch(page, { forecastItemId: forecast.id, transactionId: transaction.id });

    await page.goto(`/days?month=${MONTH}&tab=review`);
    await page.waitForLoadState("networkidle");
    const section = page.locator("#needs-review-section");
    await expect(section).toContainText("All plan items reconciled");

    await expect(section.getByTestId("empty-state").locator("xpath=ancestor::*[contains(@class,'alert-success')]")).toBeVisible();
    await page.evaluate(() => {
      document.body.style.paddingBottom = "2500px";
      window.scrollTo(0, 600);
    });
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);

    await section.getByRole("link", { name: "See month over month" }).click();

    await expect(page).toHaveURL(/\/api\/month$/);
    await expect(page.getByTestId("month-range")).toBeInViewport();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });
});
