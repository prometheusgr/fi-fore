import type { Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createTransaction,
  getCurrentMonth,
  getPreviousMonth,
  incomeCategoryId,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #616: when Needs sit above the income band's benchmark three months running, Mix reads Needs first.

const SALARY = "E2E-616-Salary";
const RENT = "E2E-616-Rent";
const CAR = "E2E-616-Car";

function withDb(workerDbPath: string, run: (db: Database.Database) => void) {
  const db = new Database(workerDbPath);
  try {
    db.pragma("busy_timeout = 5000");
    run(db);
  } finally {
    db.close();
  }
}

async function seedCategories(page: Page, workerDbPath: string) {
  await createCategory(page, SALARY, await incomeCategoryId(page));
  await createCategory(page, RENT);
  await createCategory(page, CAR);
  withDb(workerDbPath, (db) => {
    const needs = (db.prepare("SELECT id FROM rule_categories WHERE name = ?").get("Needs") as { id: number }).id;
    const map = db.prepare(
      "INSERT OR REPLACE INTO category_rule_mappings (category_id, rule_category_id) SELECT id, ? FROM categories WHERE name = ?",
    );
    map.run(needs, RENT);
    map.run(needs, CAR);
  });
}

function setIncomeBand(workerDbPath: string, band: string | null) {
  withDb(workerDbPath, (db) => {
    db.prepare("DELETE FROM user_preferences WHERE preference_key IN ('benchmark_income_band', 'needs_first_dismissed')").run();
    if (band) {
      db.prepare("INSERT INTO user_preferences (preference_key, preference_value) VALUES ('benchmark_income_band', ?)").run(band);
    }
  });
}

async function seedTightMonth(page: Page, month: string) {
  await createTransaction(page, { date: `${month}-01`, description: `Pay ${month}`, amount: 4000, category: SALARY });
  await createTransaction(page, { date: `${month}-02`, description: `Rent ${month}`, amount: -2400, category: RENT });
  await createTransaction(page, { date: `${month}-03`, description: `Car ${month}`, amount: -600, category: CAR });
}

async function openMix(page: Page) {
  await page.goto(`/api/month/mix?month=${getPreviousMonth()}`);
  await page.waitForLoadState("networkidle");
}

test.describe("Mix lens - needs-first reading (#616)", () => {
  test.beforeEach(async ({ page, workerDbPath }) => {
    await seedOnboardedHousehold(page);
    await seedCategories(page, workerDbPath);
    let month = getCurrentMonth();
    for (let i = 0; i < 3; i++) {
      month = getPreviousMonth(month);
      await seedTightMonth(page, month);
    }
  });

  test("appears on a three-month fixture, dismisses, and stays gone after reload", async ({ page, workerDbPath }) => {
    setIncomeBand(workerDbPath, "q3");

    await openMix(page);
    const card = page.getByTestId("needs-first");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("needs-first-facts").locator("dt")).toHaveText([
      "Needs",
      "67.8% of income",
      "Above the line",
      "Income where Needs is 67.8%",
    ]);
    await expect(card).toContainText(RENT);

    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/api/mix/needs-first/dismiss")),
      card.getByRole("button", { name: "Dismiss" }).click(),
    ]);
    await expect(page.getByTestId("needs-first")).toHaveCount(0);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("mix-actual")).toBeVisible();
    await expect(page.getByTestId("needs-first")).toHaveCount(0);
  });

  test("lists the gap as four facts, label left and figure right (#1814)", async ({ page, workerDbPath }) => {
    setIncomeBand(workerDbPath, "q3");

    await openMix(page);
    const facts = page.getByTestId("needs-first").getByTestId("needs-first-facts").locator("div");
    await expect(facts).toHaveCount(4);
    await expect(facts.locator("dd")).toHaveText(["$3,000", "$2,712", "$288", "$4,425"]);
    const label = await facts.first().locator("dt").boundingBox();
    const figure = await facts.first().locator("dd").boundingBox();
    expect(figure!.x).toBeGreaterThan(label!.x + label!.width);
    await expect(page.getByTestId("needs-first")).not.toContainText("Needs were");
  });

  test("stays away until an income band is chosen", async ({ page, workerDbPath }) => {
    setIncomeBand(workerDbPath, null);

    await openMix(page);
    await expect(page.getByTestId("mix-actual")).toBeVisible();
    await expect(page.getByTestId("needs-first")).toHaveCount(0);
  });
});
