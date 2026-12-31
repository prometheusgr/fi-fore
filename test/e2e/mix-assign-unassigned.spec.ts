import type { Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  getNextMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1142: the mix footnote's "Assign" opens a prefilled Savings forecast for the month.

const SALARY = "E2E-1142-Salary";
const RENT = "E2E-1142-Rent";
const BROKERAGE = "E2E-1142-Brokerage";

function mapToBucket(workerDbPath: string, bucketNames: string[], category: string) {
  const db = new Database(workerDbPath);
  try {
    db.pragma("busy_timeout = 5000");
    const placeholders = bucketNames.map(() => "?").join(",");
    const bucket = db.prepare(`SELECT id FROM rule_categories WHERE name IN (${placeholders})`).get(...bucketNames) as { id: number };
    db.prepare("INSERT OR REPLACE INTO category_rule_mappings (category_id, rule_category_id) SELECT id, ? FROM categories WHERE name = ?").run(
      bucket.id,
      category,
    );
  } finally {
    db.close();
  }
}

async function seedPlan(page: Page, workerDbPath: string, month: string) {
  await seedOnboardedHousehold(page);
  await createCategory(page, SALARY, await incomeCategoryId(page));
  await createCategory(page, RENT);
  await createCategory(page, BROKERAGE);
  mapToBucket(workerDbPath, ["Needs"], RENT);
  mapToBucket(workerDbPath, ["Savings"], BROKERAGE);
  await createForecast(page, { category: SALARY, amount: 4000, frequency: "once", target_month: month, account_type: "cash" });
  await createForecast(page, { category: RENT, amount: -2760, frequency: "once", target_month: month, account_type: "cash" });
}

test.describe("Assign unassigned income from the mix (#1142)", () => {
  const month = getNextMonth();

  test("Assign opens a prefilled Savings forecast; saving it clears the asterisk", async ({ page, workerDbPath }) => {
    await seedPlan(page, workerDbPath, month);
    await page.goto(`/api/month/mix?month=${month}`);
    const plan = page.getByTestId("mix-plan");
    await expect(plan.getByTestId("ratio-unassigned")).toContainText("*includes $1,240.00 unassigned");

    await plan.getByTestId("ratio-assign").click();

    const modal = page.getByTestId("forecast-modal");
    await expect(modal).toBeVisible();
    await expect(modal.getByLabel("Amount")).toHaveValue("-1240");
    await expect(page.getByTestId("forecast-category-select")).toHaveValue(BROKERAGE);
    await expect(page.locator("#forecast-target-month")).toHaveValue(month);

    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/api/forecast/items") && resp.request().method() === "POST"),
      modal.getByRole("button", { name: "Save" }).click(),
    ]);
    await page.goto(`/api/month/mix?month=${month}`);

    await expect(page.getByTestId("mix-plan").getByTestId("ratio-unassigned")).toHaveCount(0);
    await expect(page.getByTestId("mix-plan").getByTestId("ratio-legend")).not.toContainText("*");
    await expect(page.getByTestId("mix-plan").getByTestId("ratio-legend")).toContainText("Savings 31% · target 20%");
  });
});
