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

// #615: Mix shows a typical household in the picked income band beside yours and the 50/30/20 target.

const SALARY = "E2E-615-Salary";
const RENT = "E2E-615-Rent";
const THIRD_BAND = "$57,452 – $94,510";

function withDb(workerDbPath: string, run: (db: Database.Database) => void) {
  const db = new Database(workerDbPath);
  try {
    db.pragma("busy_timeout = 5000");
    run(db);
  } finally {
    db.close();
  }
}

async function seedTightMonths(page: Page, workerDbPath: string) {
  await createCategory(page, SALARY, await incomeCategoryId(page));
  await createCategory(page, RENT);
  withDb(workerDbPath, (db) => {
    const needs = (db.prepare("SELECT id FROM rule_categories WHERE name = ?").get("Needs") as { id: number }).id;
    db.prepare(
      "INSERT OR REPLACE INTO category_rule_mappings (category_id, rule_category_id) SELECT id, ? FROM categories WHERE name = ?",
    ).run(needs, RENT);
    db.prepare("DELETE FROM user_preferences WHERE preference_key IN ('benchmark_income_band', 'needs_first_dismissed')").run();
  });
  let month = getCurrentMonth();
  for (let i = 0; i < 3; i++) {
    month = getPreviousMonth(month);
    await createTransaction(page, { date: `${month}-01`, description: `Pay ${month}`, amount: 4000, category: SALARY });
    await createTransaction(page, { date: `${month}-02`, description: `Rent ${month}`, amount: -3000, category: RENT });
  }
}

function recordOutbound(page: Page): string[] {
  const outbound: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && !["localhost", "127.0.0.1"].includes(url.hostname)) outbound.push(request.url());
  });
  return outbound;
}

async function openMix(page: Page) {
  await page.goto(`/api/month/mix?month=${getPreviousMonth()}`);
  await page.waitForLoadState("networkidle");
}

async function pickBand(page: Page, summary: "income-band-prompt" | "income-band-change", band: string) {
  await page.getByTestId(summary).click();
  await Promise.all([
    page.waitForResponse((resp) => resp.url().includes("/api/month/mix")),
    page.getByRole("button", { name: band }).click(),
  ]);
}

async function expectBenchmark(page: Page) {
  const actual = page.getByTestId("mix-actual");
  await expect(actual.getByTestId("ratio-band")).toHaveCount(3);
  await expect(actual.getByTestId("ratio-legend")).toContainText("band 67.8%");
  await expect(page.getByTestId("benchmark-footnote")).toContainText("share of income before taxes");
}

test.describe("Mix lens - income-band benchmark (#615)", () => {
  test.beforeEach(async ({ page, workerDbPath }) => {
    await seedOnboardedHousehold(page);
    await seedTightMonths(page, workerDbPath);
  });

  test("unset shows the prompt only; a picked band shows three values per bucket and persists", async ({ page }) => {
    const outbound = recordOutbound(page);
    await openMix(page);
    await expect(page.getByTestId("income-band-prompt")).toHaveText(
      "See how your mix compares to similar households — pick an income band",
    );
    await expect(page.getByTestId("ratio-band")).toHaveCount(0);
    await expect(page.getByTestId("benchmark-footnote")).toHaveCount(0);
    await expect(page.getByTestId("needs-first")).toHaveCount(0);

    await pickBand(page, "income-band-prompt", THIRD_BAND);
    await expectBenchmark(page);
    await expect(page.getByTestId("income-band-change")).toContainText(THIRD_BAND);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expectBenchmark(page);

    expect(outbound).toEqual([]);
  });

  test("picking a band lights up the needs-first reading (#616)", async ({ page }) => {
    await openMix(page);
    await pickBand(page, "income-band-prompt", THIRD_BAND);
    await expect(page.getByTestId("needs-first")).toContainText("Above the line");
  });

  test("changes the band, then stops comparing, two clicks each", async ({ page }) => {
    await openMix(page);
    await pickBand(page, "income-band-prompt", THIRD_BAND);
    await pickBand(page, "income-band-change", "$155,925 or more");
    await expect(page.getByTestId("mix-actual").getByTestId("ratio-legend")).toContainText("band 37.3%");

    await pickBand(page, "income-band-change", "Don't compare");
    await expect(page.getByTestId("income-band-prompt")).toBeVisible();
    await expect(page.getByTestId("ratio-band")).toHaveCount(0);
  });
});
