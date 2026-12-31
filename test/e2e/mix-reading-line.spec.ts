import type { Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
  getNextMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1197: the Mix lens reads one line under the ratio, the largest gap and what makes it up.

const SALARY = "E2E-1197-Salary";
const RENT = "E2E-1197-Rent";
const POWER = "E2E-1197-Power";
const FUN = "E2E-1197-Fun";
const OVER_MONTH = "2024-03";
const ON_STANDARD_MONTH = "2024-08";

async function seedCategories(page: Page, workerDbPath: string) {
  await createCategory(page, SALARY, await incomeCategoryId(page));
  for (const name of [RENT, POWER, FUN]) await createCategory(page, name);
  const db = new Database(workerDbPath);
  try {
    db.pragma("busy_timeout = 5000");
    const bucket = (name: string) =>
      (db.prepare("SELECT id FROM rule_categories WHERE name = ?").get(name) as { id: number }).id;
    const map = db.prepare(
      "INSERT OR REPLACE INTO category_rule_mappings (category_id, rule_category_id) SELECT id, ? FROM categories WHERE name = ?",
    );
    map.run(bucket("Needs"), RENT);
    map.run(bucket("Needs"), POWER);
    map.run(bucket("Wants"), FUN);
  } finally {
    db.close();
  }
}

async function spend(page: Page, month: string, category: string, amount: number) {
  await createTransaction(page, { date: `${month}-01`, description: `${category} ${month}`, amount, category });
}

async function openMix(page: Page, month: string) {
  await page.goto(`/api/month/mix?month=${month}`);
  await page.waitForLoadState("networkidle");
}

test.describe("Mix lens - reading line (#1197)", () => {
  test.beforeEach(async ({ page, workerDbPath }) => {
    await seedOnboardedHousehold(page);
    await seedCategories(page, workerDbPath);
  });

  test("an over-needs month names the gap and its parts, each part a link that swaps in place", async ({ page }) => {
    await spend(page, OVER_MONTH, SALARY, 4000);
    await spend(page, OVER_MONTH, RENT, -2000);
    await spend(page, OVER_MONTH, POWER, -600);
    await spend(page, OVER_MONTH, FUN, -1100);
    await openMix(page, OVER_MONTH);

    const line = page.getByTestId("month-reading");
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("Needs are 65% of income, 15 points above the 50% standard");
    await expect(line).toContainText(`${RENT} 77%`);
    await expect(line).toContainText(`${POWER} 23%`);
    await expect(page.getByTestId("mix-actual").getByTestId("month-reading")).toBeVisible();

    await page.evaluate(() => ((window as unknown as { reloadMarker: boolean }).reloadMarker = true));
    await line.getByTestId("reading-part").first().click();
    await expect(page).toHaveURL(/\/api\/transactions\?categoryLeaf=E2E-1197-Rent/);
    expect(await page.evaluate(() => (window as unknown as { reloadMarker?: boolean }).reloadMarker)).toBe(true);
  });

  test("a month with every bucket on its standard says so", async ({ page }) => {
    await spend(page, ON_STANDARD_MONTH, SALARY, 4000);
    await spend(page, ON_STANDARD_MONTH, RENT, -2000);
    await spend(page, ON_STANDARD_MONTH, FUN, -1200);
    await openMix(page, ON_STANDARD_MONTH);

    await expect(page.getByTestId("month-reading")).toHaveText("All three buckets within the standard.");
  });

  test("a future month reads the plan and labels it forecast", async ({ page }) => {
    const future = getNextMonth(getNextMonth(getCurrentMonth()));
    const items = [
      await createForecast(page, { category: SALARY, amount: 4000, frequency: "monthly", account_type: "cash" }),
      await createForecast(page, { category: RENT, amount: -2600, frequency: "monthly", account_type: "cash" }),
      await createForecast(page, { category: FUN, amount: -1100, frequency: "monthly", account_type: "cash" }),
    ];
    try {
      await openMix(page, future);
      const line = page.getByTestId("mix-plan").getByTestId("month-reading");
      await expect(line).toContainText("In the plan for");
      await expect(line).toContainText("Needs are 65% of income, 15 points above the 50% standard");
      await expect(page.getByTestId("month-reading")).toHaveCount(1);
    } finally {
      for (const item of items) await deleteForecast(page, item.id);
    }
  });
});
