import type { Locator, Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1544: the current month's Current ratio is one bar, solid for spent and hatched for plan still to come, on Home and on Mix.

const SALARY = "E2E-1544-Salary";
const RENT = "E2E-1544-Rent";
const FUN = "E2E-1544-Fun";

async function seedHousehold(page: Page, workerDbPath: string) {
  await seedOnboardedHousehold(page);
  await createCategory(page, SALARY, await incomeCategoryId(page));
  await createCategory(page, RENT);
  await createCategory(page, FUN);
  const db = new Database(workerDbPath);
  try {
    db.pragma("busy_timeout = 5000");
    const bucket = (name: string) => (db.prepare("SELECT id FROM rule_categories WHERE name = ?").get(name) as { id: number }).id;
    const map = db.prepare("INSERT OR REPLACE INTO category_rule_mappings (category_id, rule_category_id) SELECT id, ? FROM categories WHERE name = ?");
    map.run(bucket("Needs"), RENT);
    map.run(bucket("Wants"), FUN);
  } finally {
    db.close();
  }
  const month = getCurrentMonth();
  expect((await page.request.post("/api/accounts", { data: { name: "Blend Checking", account_type: "cash" } })).ok()).toBe(true);
  await createTransaction(page, { date: `${month}-01`, account: "Blend Checking", description: "Pay", amount: 4000, category: SALARY });
  await createTransaction(page, { date: `${month}-01`, account: "Blend Checking", description: "Rent", amount: -2000, category: RENT });
  await createForecast(page, { category: FUN, amount: -600, frequency: "monthly", account_type: "cash" });
}

async function expectBlended(block: Locator) {
  await expect(block.locator(".ratio-bar-pending").first()).toBeVisible();
  const values = block.getByTestId("ratio-values");
  await expect(values).toContainText("Needs 50%");
  await expect(values).toContainText("Wants 0% → 15%");
  await expect(values).toContainText("Savings 0% → 35%");
  await expect(block.getByTestId("ratio-blend-key")).toContainText("Now");
  await expect(block.getByTestId("ratio-blend-key")).toContainText("Month end");
  await expect(block.locator('[title^="Wants: spent 0%, expected 15%"]')).toHaveCount(1);
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test.describe(`Blended Current ratio at ${viewport.width}px (#1544)`, () => {
    test.use({ viewport });

    test.beforeEach(async ({ page, workerDbPath }) => {
      await seedHousehold(page, workerDbPath);
    });

    test("Home's Actual columns stack the plan still to come on the spent part (#1774)", async ({ page }) => {
      await page.request.put("/api/home/ratio/view", { data: { view: "columns" } }); // The card opens on Targets (#2201); this checks Columns.
      await page.goto("/");
      const columns = page.getByTestId("home-ratio").getByTestId("ratio-columns");
      await expect(columns).toBeVisible();

      await expect(columns.locator(".ratio-col-actual .ratio-col-pending").first()).toBeVisible();
      await expect(columns.locator(".ratio-col-forecast .ratio-col-pending")).toHaveCount(0);
      await expect(columns.locator(".ratio-cols-legend")).toContainText("Still to come");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test("Months › Mix shows the same control in its one Current block", async ({ page }) => {
      await page.goto(`/api/month/mix?month=${getCurrentMonth()}`);
      const current = page.getByTestId("mix-current");

      await expectBlended(current);
      await expect(page.getByTestId("mix-actual")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  });
}
