import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, seedOnboardedHousehold } from "./helpers/test-data";

/**
 * #1555: category dropdowns get a type-to-filter box (public/select-search-controller.js),
 * so a long list is found by typing, not scrolling.
 */

const filters = (page: Page) => page.getByTestId("txn-filter-panel");
const search = (page: Page) => filters(page).getByTestId("select-search-input").first();

const shownOptions = (page: Page) =>
  filters(page)
    .getByLabel("Category", { exact: true })
    .evaluate((select: HTMLSelectElement) =>
      Array.from(select.options)
        .filter((option) => !option.hidden)
        .map((option) => option.text.trim()),
    );

test.describe("Select search - controller lifecycle", () => {
  let groceries: string;
  let garden: string;

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    groceries = `Zorbfood-${Date.now()}`;
    garden = `Quince-${Date.now()}`;
    await createCategory(page, groceries);
    await createCategory(page, garden);
    await page.goto("/api/transactions");
    await page.getByRole("button", { name: "Filters" }).click();
  });

  test("typing narrows the dropdown to categories containing the text", async ({ page }) => {
    await search(page).fill("zorb");
    const shown = await shownOptions(page);
    expect(shown).toContain(groceries);
    expect(shown).not.toContain(garden);
    expect(shown).toContain("-- All Categories --");
  });

  test("clearing the text shows every category again", async ({ page }) => {
    await search(page).fill("zorb");
    await search(page).fill("");
    const shown = await shownOptions(page);
    expect(shown).toContain(groceries);
    expect(shown).toContain(garden);
  });

  test("Enter picks the first match and applies it", async ({ page }) => {
    await search(page).fill("zorb");
    await search(page).press("Enter");
    await expect(page).toHaveURL(new RegExp(`category=${encodeURIComponent(groceries)}`));
    await expect(filters(page).getByLabel("Category", { exact: true })).toHaveValue(groceries);
  });

  test("builds one search box per dropdown after re-init", async ({ page }) => {
    await page.evaluate(() => (window as unknown as { SelectSearchController: { init(): void } }).SelectSearchController.init());
    await expect(filters(page).getByTestId("select-search-input")).toHaveCount(1);
  });
});
