import type { Locator, Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createTransaction,
  getPreviousMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1013: Month › Mix ratio bar: the legend names every bucket.

const SALARY = "E2E-1013-Salary";
const RENT = "E2E-1013-Rent";
const FUN = "E2E-1013-Fun";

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

async function expectNoClipping(locator: Locator) {
  const clipped = await locator.evaluateAll((elements) =>
    elements.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
  );
  expect(clipped).toEqual([]);
}

async function expectNoPageScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test.describe(`Ratio bar at ${viewport.width}px (#1013)`, () => {
    const month = getPreviousMonth();
    test.use({ viewport });

    test.beforeEach(async ({ page, workerDbPath }) => {
      await seedOnboardedHousehold(page);
      await seedCategories(page, workerDbPath);
      await spend(page, month, SALARY, 4000);
      await spend(page, month, RENT, -2760);
      await spend(page, month, FUN, -80);
    });

    test("Mix shows the legend, and Room to spend has a Savings row", async ({ page }) => {
      await page.goto(`/api/month/mix?month=${month}`);
      await page.waitForLoadState("networkidle");

      const legend = page.getByTestId("mix-actual").getByTestId("ratio-legend");
      await expect(legend).toContainText("Needs 69% · target 50%");
      await expect(legend).toContainText("Wants 2% · target 30%");
      await expect(page.getByTestId("mix-actual").getByTestId("ratio-unassigned")).toHaveText("*includes $1,160.00 unassigned");
      await expect(page.getByTestId("mix-actual").getByTestId("ratio-contributors")).toContainText("E2E-1013-Rent $2,760.00");
      await expectNoClipping(legend.locator("li"));
      await expectNoPageScroll(page);

      await page.goto(`/api/month/room?month=${month}`);
      const room = page.getByTestId("room-to-spend");
      await expect(room.getByRole("row", { name: /Savings/ })).toContainText("$800.00");
      await expect(room.getByRole("row", { name: /Savings/ })).toContainText("$360.00 ahead");
      const fontFamily = await room.locator("td").nth(1).evaluate((el) => getComputedStyle(el).fontFamily);
      expect(fontFamily).not.toMatch(/mono/i);
      await expectNoClipping(room);
    });
  });
}
