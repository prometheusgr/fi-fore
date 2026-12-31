import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

/**
 * #487: in Needs Review the bulk actions stay in view, a range can be selected
 * with shift-click or the keyboard,
 * and one row can be reviewed in a single click.
 */

const CURRENT_MONTH = getCurrentMonth();

interface Seed {
  category: string;
  otherCategory: string;
}

async function seedGroups(
  page: Page,
  label: string,
  rows = 3,
  otherRows = 2,
): Promise<Seed> {
  const stamp = `${label}-${Date.now()}`;
  const category = `E2E-487-${stamp}`;
  const otherCategory = `E2E-487-Other-${stamp}`;
  await createCategory(page, category);
  await createCategory(page, otherCategory);

  for (let i = 0; i < rows; i++) {
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-0${(i % 9) + 1}`,
      description: `Bulk ${stamp} row ${i + 1}`,
      amount: -10 - i,
      category,
    });
  }
  for (let i = 0; i < otherRows; i++) {
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-0${(i % 9) + 1}`,
      description: `Other ${stamp} row ${i + 1}`,
      amount: -20 - i,
      category: otherCategory,
    });
  }

  await page.goto(`/days?month=${CURRENT_MONTH}`);
  await page.waitForLoadState("networkidle");
  return { category, otherCategory };
}

const section = (page: Page) => page.locator("#needs-review-section");

// The rows showing one category; Needs review no longer groups by category (#2338).
const categoryRows = (page: Page, category: string) =>
  section(page)
    .locator(".unmatched-transaction-row")
    .filter({ has: page.locator('[data-fact="category"] .txn-row-value').getByText(category, { exact: true }) });

const groupCheckboxes = (page: Page, category: string) =>
  categoryRows(page, category).locator(".transaction-checkbox");

const bulkBar = (page: Page) => page.getByTestId("bulk-actions-bar");

const selectionCount = (page: Page) =>
  page.locator("#bulk-selection-count-inline");

/** Scroll into the list so the pinned bar has reached its sticky position. */
async function scrollIntoTheList(page: Page) {
  await page.evaluate(() => {
    const section = document.getElementById("needs-review-section");
    if (!section) return;
    const top = section.getBoundingClientRect().top + window.scrollY;
    window.scrollTo(0, top + 300);
  });
}

test.describe("Needs Review - bulk actions stay in view (#487)", () => {
  test("the action bar stays pinned at the top while scrolling (#2336)", async ({
    page,
  }) => {
    const seed = await seedGroups(page, "sticky", 12, 2);
    await groupCheckboxes(page, seed.category).first().check();
    await expect(bulkBar(page)).toBeVisible();

    await scrollIntoTheList(page);

    await expect(bulkBar(page)).toBeInViewport();
    const bar = (await bulkBar(page).boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(-1);
    expect(bar.y).toBeLessThan(24);
  });

  test("the action bar stays pinned at the top at phone width", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 720 });
    const seed = await seedGroups(page, "phone", 8, 2);
    await groupCheckboxes(page, seed.category).first().check();

    await scrollIntoTheList(page);

    const bar = (await bulkBar(page).boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(-1);
    expect(bar.y).toBeLessThan(24);
  });

  test("shift-click selects the range between two rows", async ({ page }) => {
    const seed = await seedGroups(page, "range", 3, 2);
    const boxes = groupCheckboxes(page, seed.category);

    await boxes.nth(0).check();
    await boxes.nth(2).click({ modifiers: ["Shift"] });

    await expect(boxes.nth(0)).toBeChecked();
    await expect(boxes.nth(1)).toBeChecked();
    await expect(boxes.nth(2)).toBeChecked();
    await expect(selectionCount(page)).toHaveText("3 selected");
    for (const box of await groupCheckboxes(page, seed.otherCategory).all()) {
      await expect(box).not.toBeChecked();
    }
  });

  test("the keyboard selects a range of rows", async ({ page }) => {
    const seed = await seedGroups(page, "keyboard", 3, 2);
    const boxes = groupCheckboxes(page, seed.category);

    await boxes.nth(0).focus();
    await page.keyboard.press("Space");
    await expect(boxes.nth(0)).toBeChecked();

    await page.keyboard.press("Shift+ArrowDown");
    await expect(boxes.nth(1)).toBeChecked();

    await page.keyboard.press("Shift+ArrowDown");
    await expect(boxes.nth(2)).toBeChecked();
    await expect(selectionCount(page)).toHaveText("3 selected");
  });

  test("a row can be reviewed in one click, with the existing Undo", async ({
    page,
  }) => {
    const seed = await seedGroups(page, "row", 3, 1);
    const row = categoryRows(page, seed.category)
      .first();

    await chooseOther(row, "Mark as reviewed");

    await expect(
      categoryRows(page, seed.category),
    ).toHaveCount(2);
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Marked 1 item as reviewed");

    await notice.getByRole("button", { name: "Undo" }).click();
    await expect(
      categoryRows(page, seed.category),
    ).toHaveCount(3);
  });

  test("the count and Mark as Reviewed work across groups", async ({
    page,
  }) => {
    const seed = await seedGroups(page, "cross", 3, 2);
    await groupCheckboxes(page, seed.category).first().check();
    await groupCheckboxes(page, seed.otherCategory).first().check();
    await expect(selectionCount(page)).toHaveText("2 selected");

    await bulkBar(page).getByRole("button", { name: "Mark as Reviewed" }).click();

    await expect(
      categoryRows(page, seed.category),
    ).toHaveCount(2);
    await expect(
      categoryRows(page, seed.otherCategory),
    ).toHaveCount(1);
    await expect(page.getByTestId("undo-notice")).toContainText(
      "Marked 2 items as reviewed",
    );
  });
});
