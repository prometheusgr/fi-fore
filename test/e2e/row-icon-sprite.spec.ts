import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createTransaction, getPreviousMonth } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// #2352: row icons are <use> references to one sprite in the page wrapper; they draw on a page load and on an htmx-swapped row.

const MONTH = getPreviousMonth();

async function seedRow(page: Page): Promise<{ id: number; description: string }> {
  const description = `E2E-2352 sprite ${Date.now()}`;
  const { id } = await createTransaction(page, { date: `${MONTH}-05`, description, amount: -12.5, category: "Groceries" });
  await page.goto(`/days?month=${MONTH}&tab=review`);
  await page.waitForLoadState("networkidle");
  return { id, description };
}

async function expectDrawnIcons(row: Locator) {
  const svgs = row.locator("svg.txn-row-svg:visible");
  await expect(svgs).not.toHaveCount(0);
  for (const svg of await svgs.all()) {
    const box = await svg.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(0);
    expect(box?.height ?? 0).toBeGreaterThan(0);
    const { stroke, color } = await svg.evaluate((el) => ({ stroke: getComputedStyle(el).stroke, color: getComputedStyle(el).color }));
    expect(stroke).toBe(color);
    const href = await svg.locator("use").getAttribute("href");
    expect(href).toMatch(/^#row-icon-/);
    await expect(svg.page().locator(`symbol${href}`)).toHaveCount(1);
  }
}

test.describe("Row icons share one sprite (#2352)", () => {
  test("Needs Review rows draw their icons from the page's single sprite", async ({ page }) => {
    const { description } = await seedRow(page);
    const row = page.locator('[data-testid="txn-row"]').filter({ hasText: description });

    await expect(page.locator("svg.row-icon-sprite")).toHaveCount(1);
    await expectDrawnIcons(row);
  });

  test("a row swapped in by htmx still draws its icons", async ({ page }) => {
    const { id, description } = await seedRow(page);
    const row = page.locator('[data-testid="txn-row"]').filter({ hasText: description });

    await withHtmxSwap(page, () =>
      page.evaluate(
        ([rowId, month]) => {
          const target = document.querySelector(`[data-testid="txn-row"][data-transaction-id="${rowId}"]`);
          return (window as unknown as { htmx: { ajax: (m: string, u: string, o: unknown) => Promise<void> } }).htmx.ajax(
            "GET",
            `/api/transaction-rows/${rowId}?surface=needs-review&month=${month}`,
            { target, swap: "outerHTML" },
          );
        },
        [id, MONTH] as const,
      ),
    );

    await expect(page.locator("svg.row-icon-sprite")).toHaveCount(1);
    await expectDrawnIcons(row);
  });
});
