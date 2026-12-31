import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth } from "./helpers/test-data";

/**
 * #682, #2046: the Needs Review rows stay inside their sub-panel at every supported width,
 * action buttons included; nothing scrolls sideways.
 */

const MONTH = getCurrentMonth();
const WIDTHS = [1440, 1280, 1100, 768, 375];

test.describe("Needs Review - rows fit their panel (#682)", () => {
  test.beforeEach(async ({ page }) => {
    const category = `E2E-682 ${Date.now()}`;
    await createCategory(page, category);
    await createForecast(page, {
      category,
      amount: -45,
      frequency: "monthly",
      target_month: MONTH,
      notes: "A long note that would rather stay on one line than wrap inside its cell",
    });
    await createTransaction(page, {
      date: `${MONTH}-02`,
      description: `E2E-682 transaction with a long description to push the table ${Date.now()}`,
      amount: -45,
    });
  });

  for (const width of WIDTHS) {
    test(`rows and their buttons stay inside the section at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/days?month=${MONTH}`);
      await page.waitForLoadState("networkidle");

      const overflows = await page.evaluate(() => {
        const out: string[] = [];
        const panels = document.querySelectorAll<HTMLElement>("#needs-review-section .review-group");
        const rows = document.querySelectorAll('#needs-review-section .review-group [data-testid="txn-row"]');
        // A selector that matches nothing would pass every width.
        if (panels.length < 2 || rows.length < 2) out.push("no rows to measure");
        for (const panel of panels) {
          const panelRight = panel.getBoundingClientRect().right;
          for (const row of panel.querySelectorAll<HTMLElement>('[data-testid="txn-row"]')) {
            if (row.getBoundingClientRect().right > panelRight + 1) out.push(`row spills: ${row.dataset.transactionId ?? ""}`);
            for (const button of row.querySelectorAll<HTMLElement>("button, summary")) {
              if (button.checkVisibility() && button.getBoundingClientRect().right > panelRight + 1) out.push(`button spills: ${button.textContent?.trim()}`);
            }
          }
        }
        return out;
      });

      expect(overflows).toEqual([]);
    });
  }

  test("a plan item row's Other menu opens on screen", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto(`/days?month=${MONTH}`);
    await page.waitForLoadState("networkidle");

    const row = page.locator('#needs-review-section [data-testid="txn-row"][data-kind="plan"]').first();
    await row.getByTestId("row-other").click();
    const menu = row.getByRole("menu");
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(1100);
  });
});
