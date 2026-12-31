import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  getCurrentMonth,
  getPreviousMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1815: clicking a bucket on Home's Ratio opens its categories largest first, with trend and recurring part.

const DINING = "E2E-1815-Dining";
const STREAMING = "E2E-1815-Streaming";
const ACCOUNT = "Drill Checking";

async function seedHousehold(page: Page) {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createCategory(page, DINING);
  await createCategory(page, STREAMING);
  const account = await page.request.post("/api/accounts", { data: { name: ACCOUNT, account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createTransaction(page, { date: `${month}-01`, account: ACCOUNT, description: "Pay", amount: 3000, category: "Income" });
  await createTransaction(page, { date: `${month}-01`, account: ACCOUNT, description: "Dinner out", amount: -400, category: DINING });
  await createTransaction(page, { date: `${getPreviousMonth()}-10`, account: ACCOUNT, description: "Dinner before", amount: -250, category: DINING });
  const stream = await createTransaction(page, { date: `${month}-01`, account: ACCOUNT, description: "Stream", amount: -15, category: STREAMING });
  const plan = await createForecast(page, { category: STREAMING, amount: -15, frequency: "monthly", account_type: "cash" });
  await createMatch(page, { forecastItemId: plan.id, transactionId: stream.id });
}

test.describe("Bucket drill-in (#1815)", () => {
  test.beforeEach(async ({ page }) => {
    await seedHousehold(page);
  });

  test("click Wants on Home: categories largest first with trend and recurring part, each reaching its transactions", async ({ page }) => {
    await page.goto("/");
    const wants = page.getByTestId("home-ratio").getByTestId("ratio-panel-targets").getByTestId("ratio-bucket-link-wants");
    await expect(wants).toBeVisible();

    await withHtmxSwap(page, () => wants.click());
    await expect(page).toHaveURL(/\/api\/month\/mix\?month=\d{4}-\d{2}&breakdown=(current|actual)&bucket=wants#ratio-(current|actual)$/);

    const drillIn = page.getByTestId("ratio-drill-in");
    await expect(drillIn).toBeVisible();
    await expect(drillIn).toBeInViewport();
    await expect(drillIn.locator(".ratio-breakdown-head")).toContainText("Wants");

    const lines = drillIn.getByTestId("ratio-breakdown-part");
    await expect(lines.getByTestId("ratio-breakdown-category")).toHaveText([DINING, STREAMING]);
    await expect(lines.getByTestId("ratio-drill-in-trend")).toHaveCount(2);
    await expect(lines.nth(0).getByTestId("ratio-drill-in-trend")).toContainText("$250.00");
    await expect(lines.getByTestId("ratio-drill-in-recurring")).toHaveText(["one-off", "all recurring"]);

    await withHtmxSwap(page, () => lines.nth(0).getByTestId("ratio-breakdown-category").click());
    await expect(page).toHaveURL(new RegExp(`categoryLeaf=${DINING}`));
    await expect(page.getByText("Dinner out")).toBeVisible();
  });

  test("All buckets goes back to the whole breakdown", async ({ page }) => {
    await page.goto("/");
    await withHtmxSwap(page, () => page.getByTestId("home-ratio").getByTestId("ratio-panel-targets").getByTestId("ratio-bucket-link-wants").click());

    await withHtmxSwap(page, () => page.getByTestId("ratio-drill-in-all").click());
    await expect(page.getByTestId("ratio-drill-in")).toHaveCount(0);
    await expect(page.locator('[data-testid="ratio-breakdown"][open]').getByTestId("ratio-breakdown-bucket")).toHaveCount(3);
  });

  test("drills in from the Mix breakdown's bucket name too", async ({ page }) => {
    await page.goto(`/api/month/mix?month=${getCurrentMonth()}&breakdown=actual#ratio-actual`);
    const opened = page.locator('[data-testid="ratio-breakdown"][open]');
    await withHtmxSwap(page, () => opened.getByTestId("ratio-breakdown-drill-in-wants").first().click());

    await expect(page.getByTestId("ratio-drill-in")).toBeVisible();
    await expect(page.getByTestId("ratio-drill-in").getByTestId("ratio-breakdown-category").first()).toHaveText(DINING);
  });
});
