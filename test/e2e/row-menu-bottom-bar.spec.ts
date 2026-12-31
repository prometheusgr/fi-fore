import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openPlanGroups } from "./helpers/planItems";
import { createCategory, createForecast, getPreviousMonth } from "./helpers/test-data";

// #2550: on a phone a row's ⋯ menu opens fully above the bottom bar, flipping upward when there is no room below.

const MONTH = getPreviousMonth();

async function seedRows(page: Page) {
  const stamp = Date.now();
  for (let i = 0; i < 8; i++) {
    const category = `E2E-2550-${stamp}-${i}`;
    await createCategory(page, category);
    await createForecast(page, { category, amount: -80, frequency: "monthly", target_month: MONTH, notes: `Plan ${stamp} ${i}`, account_type: "cash" });
  }
  await page.goto(`/api/forecasts?month=${MONTH}`);
  await page.waitForLoadState("networkidle");
  await openPlanGroups(page);
  return page.locator('[data-testid="txn-row"][data-forecast-id]').last();
}

test.describe("Row menu clears the bottom bar (#2550)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a menu opened just above the bottom bar flips up and every item is reachable", async ({ page }) => {
    const row = await seedRows(page);
    const toggle = row.getByRole("button", { name: /Other actions/ });
    const bar = page.getByTestId("nav-bottom-bar");
    await toggle.scrollIntoViewIfNeeded();
    const barTop = (await bar.boundingBox())!.y;
    const at = (await toggle.boundingBox())!;
    await page.evaluate((delta) => window.scrollBy(0, delta), at.y + at.height - (barTop - 8));
    await page.waitForFunction("window.OverflowMenu && window.OverflowMenu.documentBound === true");
    await toggle.click();

    const items = row.getByRole("menuitem");
    const count = await items.count();
    expect(count).toBeGreaterThan(1);
    for (let i = 0; i < count; i++) {
      const box = (await items.nth(i).boundingBox())!;
      expect(box.y + box.height, `item ${i} ends above the bottom bar`).toBeLessThanOrEqual(barTop);
      expect(box.y, `item ${i} starts inside the viewport`).toBeGreaterThanOrEqual(0);
    }
    const last = (await items.last().boundingBox())!;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[role="menuitem"]')?.textContent, [last.x + last.width / 2, last.y + last.height / 2]);
    expect(hit).toBe(await items.last().textContent());
  });
});
