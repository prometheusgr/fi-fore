import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  categoryIdByName,
  createCategory,
  createTransaction,
  getPreviousMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #2557: No plan item yet splits by category, with a budget for the group.
const MONTH = getPreviousMonth();

async function seed(page: Page, stamp: number) {
  await seedOnboardedHousehold(page);
  const parent = `E2E-Food-${stamp}`;
  const groceries = `E2E-Groc-${stamp}`;
  const dining = `E2E-Dine-${stamp}`;
  await createCategory(page, parent);
  const parentId = await categoryIdByName(page, parent);
  await createCategory(page, groceries, parentId);
  await createCategory(page, dining, parentId);
  const merchants = ["VONS", "VONS", "VONS", "VONS", "SMART FINAL", "SMART FINAL", "TRADER JOES"];
  for (const [i, merchant] of merchants.entries()) {
    await createTransaction(page, { date: `${MONTH}-${String(i + 2).padStart(2, "0")}`, description: `${merchant} ${stamp}`, amount: -20, category: groceries });
  }
  await createTransaction(page, { date: `${MONTH}-12`, description: `CHIPOTLE ${stamp}`, amount: -15, category: dining });
  await createTransaction(page, { date: `${MONTH}-13`, description: `ZELLE ${stamp}`, amount: -50, category: "Uncategorized" });
  await page.goto(`/days?month=${MONTH}&tab=review`);
  return { parent, groceries, dining };
}

const noPlan = (page: Page) => page.getByTestId("review-group-no-plan");
const block = (page: Page, category: string) => noPlan(page).locator(`[data-testid="review-category"][data-category="${category}"]`);

test.describe("Needs review: No plan item yet by category (#2557)", () => {
  test("lists charges under category headers, most first, uncategorized last, with merchants", async ({ page }) => {
    const stamp = Date.now();
    const { groceries, dining } = await seed(page, stamp);
    const blocks = noPlan(page).getByTestId("review-category");
    await expect(blocks).toHaveCount(3);
    await expect(blocks.nth(0)).toHaveAttribute("data-category", groceries);
    await expect(blocks.nth(1)).toHaveAttribute("data-category", dining);
    await expect(blocks.nth(2)).toHaveAttribute("data-category", "Uncategorized");
    const header = blocks.nth(0).getByTestId("review-category-toggle");
    await expect(header).toContainText(`${groceries} · 7 charges · -$140.00`);
    await expect(header.locator(".review-category-merchants")).toHaveText("VONS 4 · SMART FINAL 2 · TRADER JOES 1");
    await expect(blocks.nth(2).getByTestId("review-category-set-budget")).toHaveCount(0);
    await expect(page.getByTestId("days-tab-review-count")).toHaveText(/^9/);
  });

  test("a header opens and closes its rows from the keyboard; Show N more reveals the rest", async ({ page }) => {
    const stamp = Date.now();
    const { groceries } = await seed(page, stamp);
    const groceriesBlock = block(page, groceries);
    const header = groceriesBlock.getByTestId("review-category-toggle");
    const rows = groceriesBlock.getByTestId("txn-row");
    await expect(rows.filter({ visible: true })).toHaveCount(5);
    await groceriesBlock.getByTestId("review-category-more").click();
    await expect(rows.filter({ visible: true })).toHaveCount(7);
    await expect(groceriesBlock.getByTestId("review-category-more")).toHaveCount(0);

    await header.focus();
    await page.keyboard.press("Enter");
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(rows.filter({ visible: true })).toHaveCount(0);
    await page.keyboard.press("Space");
    await expect(header).toHaveAttribute("aria-expanded", "true");
    await expect(rows.filter({ visible: true })).toHaveCount(7);
  });

  test("Set a budget opens the budget dialog; saving it clears the covered charges without a reload", async ({ page }) => {
    const stamp = Date.now();
    const { groceries } = await seed(page, stamp);
    const groceriesBlock = block(page, groceries);
    await expect(groceriesBlock.locator(".review-category-note")).toHaveText("One budget covers all 7");
    await page.evaluate(() => ((window as unknown as { __noReload: boolean }).__noReload = true));

    await groceriesBlock.getByRole("button", { name: `Set a budget for ${groceries}` }).click();
    const dialog = page.locator("#category-budget-modal");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("category-budget-category")).toContainText(groceries);
    await expect(dialog.getByTestId("category-budget-amount")).toHaveValue("140.00");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}`) && r.request().method() === "GET"),
      dialog.getByTestId("category-budget-save").click(),
    ]);
    await expect(block(page, groceries)).toHaveCount(0);
    await expect(page.getByTestId("days-tab-review-count")).toHaveText(/^2/);
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);
  });

  test("Other offers the parent's budget, naming the subcategories it covers", async ({ page }) => {
    const stamp = Date.now();
    const { parent, groceries, dining } = await seed(page, stamp);
    const groceriesBlock = block(page, groceries);
    await groceriesBlock.locator(".review-category-header").getByRole("button", { name: "Other" }).click();
    const other = groceriesBlock.locator(".review-category-header").getByRole("button", { name: "Other" });
    const item = groceriesBlock.getByRole("menuitem", { name: new RegExp(`Set a budget for ${parent}`) });
    await expect(item).toContainText(/Covers /);
    for (const sub of [groceries, dining]) await expect(item).toContainText(sub);
    await item.click();
    const dialog = page.locator("#category-budget-modal");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(other).toBeFocused();
    await other.click();
    await item.click();
    await expect(dialog.getByTestId("category-budget-category")).toContainText(parent);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}`) && r.request().method() === "GET"),
      dialog.getByTestId("category-budget-save").click(),
    ]);
    await expect(noPlan(page).getByTestId("review-category")).toHaveCount(1);
    await expect(page.getByTestId("days-tab-review-count")).toHaveText(/^1/);
  });
  test("Select transactions ticks only the rows on screen, not those behind Show N more or a closed category (#2562)", async ({ page }) => {
    const stamp = Date.now();
    const { groceries, dining } = await seed(page, stamp);
    const groceriesBlock = block(page, groceries);
    await block(page, dining).getByTestId("review-category-toggle").click();
    await expect(block(page, dining).getByTestId("txn-row").filter({ visible: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Select transactions" }).click();
    // 5 of 7 groceries shown, dining closed, 1 uncategorized shown
    await expect(page.locator("#bulk-selection-count-inline")).toHaveText("6 selected");
    await expect(page.locator(".transaction-checkbox:checked")).toHaveCount(6);

    await groceriesBlock.getByTestId("review-category-more").click();
    await page.getByRole("button", { name: "Select transactions" }).click();
    await expect(page.locator("#bulk-selection-count-inline")).toHaveText("8 selected");
  });
  test("closing a category unticks its rows and drops them from the count; other categories keep theirs (#2618)", async ({ page }) => {
    const stamp = Date.now();
    const { groceries, dining } = await seed(page, stamp);
    const groceriesBlock = block(page, groceries);
    const diningBlock = block(page, dining);
    const markReviewed = page.getByRole("button", { name: /Mark as Reviewed/ });

    await groceriesBlock.locator(".transaction-checkbox").nth(0).check();
    await groceriesBlock.locator(".transaction-checkbox").nth(1).check();
    await diningBlock.locator(".transaction-checkbox").first().check();
    await expect(page.locator("#bulk-selection-count-inline")).toHaveText("3 selected");

    await groceriesBlock.getByTestId("review-category-toggle").click();
    await expect(page.locator("#bulk-selection-count-inline")).toHaveText("1 selected");
    await expect(diningBlock.locator(".transaction-checkbox:checked")).toHaveCount(1);

    await diningBlock.getByTestId("review-category-toggle").click();
    await expect(page.locator("#bulk-selection-count-inline")).toHaveText("0 selected");
    await expect(markReviewed).toBeHidden();

    await groceriesBlock.getByTestId("review-category-toggle").click();
    await diningBlock.getByTestId("review-category-toggle").click();
    await expect(page.locator(".transaction-checkbox:checked")).toHaveCount(0);
  });
});
