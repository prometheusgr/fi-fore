import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2353: a plan line's category icon takes its bucket's tint, as a bank row's does.

const MONTH = getPreviousMonth();

async function seedPlanLines(page: Page) {
  await seedOnboardedHousehold(page);
  const stamp = Date.now();
  const unmapped = `E2E-2353-${stamp}`;
  await createCategory(page, unmapped);
  const needs = await createForecast(page, { category: "Groceries", amount: -80, frequency: "once", target_month: MONTH, notes: `Needs ${stamp}` });
  const plain = await createForecast(page, { category: unmapped, amount: -20, frequency: "once", target_month: MONTH, notes: `Plain ${stamp}` });
  return { stamp, needs, plain };
}

test.describe("Plan line bucket tint (#2353)", () => {
  test("Needs review tints a plan line by its bucket and keeps the neutral tint without one", async ({ page }) => {
    const { stamp } = await seedPlanLines(page);
    await page.goto(`/days?month=${MONTH}&tab=review`);
    const rows = page.getByTestId("unmatched-forecast-rows");
    const needs = rows.getByTestId("txn-row").filter({ hasText: `Needs ${stamp}` });
    const plain = rows.getByTestId("txn-row").filter({ hasText: `Plain ${stamp}` });

    await expect(needs).toHaveAttribute("style", /--row-bucket: var\(--needs\)/);
    await expect(needs.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("Needs");
    await expect(plain).toHaveAttribute("style", /--row-bucket: var\(--bucket-other\)/);
    await expect(plain.locator('[data-fact="bucket"]')).toHaveCount(0);
  });

  test("Reviewed tints a plan line by its bucket", async ({ page }) => {
    const { stamp, needs } = await seedPlanLines(page);
    const res = await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", {
      data: { transaction_ids: [], forecast_ids: [needs.id], month: MONTH },
    });
    expect(res.ok()).toBe(true);
    await page.goto(`/days?month=${MONTH}&tab=review`);
    const list = page.getByTestId("reviewed-items");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}/reviewed`)),
      list.locator("summary").click(),
    ]);
    const row = list.getByTestId("txn-row").filter({ hasText: `Needs ${stamp}` });

    await expect(row).toHaveAttribute("style", /--row-bucket: var\(--needs\)/);
    await expect(row.getByTestId("txn-row-icon")).toBeVisible();
    await expect(row.locator('[data-fact="bucket"] .txn-row-value')).toHaveText("Needs");
  });
});
