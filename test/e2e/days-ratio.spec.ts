import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getNextMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #1291: Days shows the Home Ratio card for whichever month is selected, past months from actuals.

const RENT = "E2E-1291-Rent";
const PHONE = { width: 390, height: 844 };

async function seedHousehold(page: Page, pastMonth: string) {
  await seedOnboardedHousehold(page);
  await createCategory(page, RENT);
  await page.request.post("/api/accounts", { data: { name: "Ratio Checking", account_type: "cash" } });
  await createTransaction(page, { date: `${pastMonth}-01`, account: "Ratio Checking", description: "Pay", amount: 3000, category: "Income" });
  await createTransaction(page, { date: `${pastMonth}-02`, account: "Ratio Checking", description: "Rent", amount: -1200, category: RENT });
  await createForecast(page, { category: RENT, amount: -1500, frequency: "monthly", account_type: "cash" });
}

test.describe("Ratio on Days (#1291)", () => {
  const past = getPreviousMonth(getPreviousMonth(getCurrentMonth()));

  test.beforeEach(async ({ page }) => {
    await seedHousehold(page, past);
  });

  test("a past month reads from actuals, never the plan-still-to-come blend", async ({ page }) => {
    await page.goto(`/days?month=${past}&tab=ratio`);

    const card = page.getByTestId("days-ratio-card");
    await expect(card.getByRole("heading", { name: /^Ratio · / })).toBeVisible();
    await expect(card.getByTestId("ratio-view-switch")).toBeVisible();
    await expect(card.locator(".home-ratio-key")).toHaveCount(0);
    await expect(card.locator(".ratio-col-pending")).toHaveCount(0);
    await expect(card.getByTestId("home-ratio-spent")).toHaveText("Spent $1,200.00 of $1,500.00 planned");
  });

  test("the current and a future month render the card too", async ({ page }) => {
    for (const month of [getCurrentMonth(), getNextMonth()]) {
      await page.goto(`/days?month=${month}&tab=ratio`);
      await expect(page.getByTestId("days-ratio-card").getByRole("heading", { name: /^Ratio · / })).toBeVisible();
      await expect(page.getByTestId("days-ratio-card").getByTestId("home-ratio-spent")).toHaveText("Spent $0.00 of $1,500.00 planned");
    }
  });

  test("at phone width the three column groups fit side by side, nothing scrolls sideways and the tabs stay one row (#1468, #1774, #2336)", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.request.put("/api/home/ratio/view", { data: { view: "columns" } }); // The card opens on Targets (#2201); this checks Columns.
    await page.goto(`/days?month=${past}&tab=ratio`);

    const card = page.getByTestId("days-ratio-card");
    await expect(card.getByTestId("ratio-columns")).toBeVisible();
    await card.getByTestId("ratio-columns").scrollIntoViewIfNeeded();
    const groups = await card.locator('[data-testid^="ratio-group-"]').all();
    expect(groups).toHaveLength(3);
    const tops = [];
    for (const group of groups) {
      await expect(group).toBeInViewport();
      tops.push((await group.boundingBox())!.y);
    }
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await page.getByRole("navigation", { name: "Check-in sections" }).boundingBox())!.height).toBeLessThanOrEqual(64);
  });
});
