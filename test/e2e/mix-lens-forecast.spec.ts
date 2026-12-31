import type { Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
  getNextMonth,
  getPreviousMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #784, #1544: the Mix lens shows the current month as one blended Current block before the plan.

const SALARY = "E2E-784-Salary";
const RENT = "E2E-784-Rent";
const FUN = "E2E-784-Fun";

async function seedCategories(page: Page, workerDbPath: string) {
  await createCategory(page, SALARY, await incomeCategoryId(page));
  await createCategory(page, RENT);
  await createCategory(page, FUN);
  const db = new Database(workerDbPath);
  try {
    db.pragma("busy_timeout = 5000");
    const bucket = (name: string) =>
      (db.prepare("SELECT id FROM rule_categories WHERE name = ?").get(name) as { id: number }).id;
    const map = db.prepare(
      "INSERT OR REPLACE INTO category_rule_mappings (category_id, rule_category_id) SELECT id, ? FROM categories WHERE name = ?",
    );
    map.run(bucket("Needs"), RENT);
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

test.describe("Mix lens - month-end forecast (#784)", () => {
  const current = getCurrentMonth();

  test.beforeEach(async ({ page, workerDbPath }) => {
    await seedOnboardedHousehold(page);
    await seedCategories(page, workerDbPath);
  });

  test("current month shows one blended Current block, then Forecast (#1544)", async ({ page }) => {
    await spend(page, current, SALARY, 4000);
    await spend(page, current, RENT, -2000);
    await createForecast(page, { category: FUN, amount: -600, frequency: "monthly", account_type: "cash" });

    await openMix(page, current);

    const blocks = page.locator('[data-testid="mix-actual"], [data-testid="mix-current"], [data-testid="mix-plan"]');
    await expect(blocks).toHaveCount(2);
    await expect(blocks.nth(0)).toHaveAttribute("data-testid", "mix-current");
    await expect(blocks.nth(1)).toHaveAttribute("data-testid", "mix-plan");
    await expect(page.getByTestId("mix-current")).toContainText("Current");
    await expect(page.getByTestId("mix-current").locator('[title="Wants: spent 0%, expected 15%"]')).toHaveCount(1);
  });

  test("a past month shows no Current block", async ({ page }) => {
    const past = getPreviousMonth();
    await spend(page, past, SALARY, 4000);
    await spend(page, past, FUN, -2000);

    await openMix(page, past);

    await expect(page.getByTestId("mix-actual")).toBeVisible();
    await expect(page.getByTestId("mix-current")).toHaveCount(0);
  });

  test("a future month shows no Current block", async ({ page }) => {
    await createForecast(page, { category: RENT, amount: -2000, frequency: "monthly", account_type: "cash" });

    await openMix(page, getNextMonth());

    await expect(page.getByTestId("mix-plan")).toBeVisible();
    await expect(page.getByTestId("mix-current")).toHaveCount(0);
  });

  test("Room to spend is unchanged by the forecast", async ({ page }) => {
    await spend(page, current, SALARY, 4000);
    await spend(page, current, RENT, -2000);
    await createForecast(page, { category: FUN, amount: -600, frequency: "monthly", account_type: "cash" });

    // Room to spend lives on Days › Ratio since #2431, from this fragment.
    await page.goto(`/api/month/room?month=${current}`);
    const needsRow = page.getByTestId("room-to-spend").getByRole("row", { name: /Needs/ });
    await expect(needsRow).toContainText("$2,000");
  });
});
