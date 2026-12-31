import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createTransaction, seedOnboardedHousehold } from "./helpers/test-data";

// #1172: Your mix and data freshness / cash runway moved from Days to Home.

test.describe("Days hands the overview to Home (#1172)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.request.post("/api/accounts", { data: { name: "Checking", account_type: "cash" } });
    await createTransaction(page, { date: "2020-01-02", account: "Checking", description: "Old", amount: -4 });
  });

  test("Your mix, cash runway and data freshness no longer render on Days", async ({ page }) => {
    await page.goto("/days?tab=cash");

    await expect(page.getByTestId("cash-position-section")).toBeVisible();
    for (const gone of ["days-ratio", "cash-runway-section", "data-freshness-section", "cash-health-widgets"]) {
      await expect(page.getByTestId(gone)).toHaveCount(0);
    }
  });

  test("the Overview on Home link opens Home", async ({ page }) => {
    await page.goto("/days");

    await withHtmxSwap(page, () => page.getByTestId("days-home-link").click());

    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId("home-headline-slot")).toBeVisible();
  });
});
