import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createTransaction,
  getPreviousMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1506: the 20% bucket reads Savings everywhere; the starter category named Savings sits under it.

const SALARY = "E2E-1506-Salary";
const row = (page: Page, name: string) => page.locator(`[data-category-name="${name}"]`).first();

test.describe("The 20% bucket is named Savings (#1506)", () => {
  const month = getPreviousMonth();

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createCategory(page, SALARY, await incomeCategoryId(page));
    await createTransaction(page, { date: `${month}-01`, description: "Pay", amount: 4000, category: SALARY });
    await createTransaction(page, { date: `${month}-02`, description: "Rent", amount: -1000, category: "Rent" });
  });

  test("Mix names Savings in the legend and Room to spend", async ({ page }) => {
    await page.goto(`/api/month/mix?month=${month}`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("mix-actual").getByTestId("ratio-legend")).toContainText("Savings 75%");
    // The bucket name, not the Investment account type the sidebar and filters show (#1724).
    await expect(page.locator("#main")).not.toContainText(/\bInvest\b/);
    await page.goto(`/api/month/room?month=${month}`);
    await expect(page.getByTestId("room-to-spend").getByRole("row", { name: /Savings/ })).toBeVisible();
  });

  test("Budget rules and Categories file the investing categories under Savings", async ({ page }) => {
    await page.goto("/budget-rules/config");
    await expect(page.locator("#main")).toContainText("Savings: 20%");
    await expect(page.locator("#main")).not.toContainText(/Invest: \d/);

    // Buckets are set on Categories now (#2477).
    await page.goto("/api/categories?show=all");
    await expect(row(page, "Investments").getByTestId("category-bucket")).toContainText("Savings");
    await expect(row(page, "Retirement Contributions").getByTestId("category-bucket")).toContainText("Savings");
    await expect(row(page, "Savings").getByTestId("category-bucket")).toContainText("Savings");
  });
});
