import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";

/**
 * #768: the Always categorize offer follows a category change made in a Needs Review row
 * (docs/CATEGORY_RULES_SPEC.md › The offer), through the reload that moves the row.
 */

const MONTH = getCurrentMonth();

test.describe("Needs Review - Always categorize offer", () => {
  async function seed(page: Page, label: string, rows = 3) {
    const stamp = `${label}-${Date.now()}`;
    const oldCategory = "Uncategorized";
    const newCategory = `E2E-768 New ${stamp}`;
    const description = `VONS #2103 ${stamp}`;
    await createCategory(page, oldCategory);
    await createCategory(page, newCategory);
    for (let day = 1; day <= rows; day++) {
      await createTransaction(page, {
        date: `${MONTH}-0${day}`,
        description: `${description} 0${day}`,
        amount: -10 * day,
      });
    }
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    await page.goto(`/days?month=${MONTH}`);
    await page.waitForLoadState("networkidle");
    return { stamp, oldCategory, newCategory, description };
  }

  const reviewRows = (page: Page, description: string) =>
    page.locator("#needs-review-section .unmatched-transaction-row").filter({ hasText: description });

  // This test's rows showing one category (other specs share the worker database); Needs review no longer groups by category (#2338).
  const groupRows = (page: Page, category: string, description: string) =>
    reviewRows(page, description).filter({
      has: page.locator('[data-fact="category"] .txn-row-value').getByText(category, { exact: true }),
    });

  async function changeCategory(page: Page, description: string, index: number, category: string) {
    const row = reviewRows(page, description).nth(index);
    await row.getByTestId("transaction-category-button").click();
    const select = row.getByTestId("txn-row-select");
    await expect(select.locator(`option[value="${category}"]`)).toHaveCount(1);
    await select.selectOption(category);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.getByTestId("txn-row-save").click(),
    ]);
    // The reload that moves the row has landed; the next step acts on the fresh view.
    if (category !== "Uncategorized") {
      await expect(groupRows(page, category, description).first()).toBeVisible();
      // The repaint hands focus back to the row's button last; a step that focuses the bar earlier loses it.
      await expect(groupRows(page, category, description).first().getByTestId("transaction-category-button")).toBeFocused();
    }
  }

  test("the offer stands out from the page and stays out of the way (#940)", async ({ page }) => {
    const { description, newCategory } = await seed(page, "noticeable");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await changeCategory(page, description, 0, newCategory);

    const bar = page.getByTestId("rule-offer-bar");
    await expect(page.getByTestId("rule-offer-label")).toHaveText("Rule suggestion");
    await expect(bar).not.toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(bar).toHaveCSS("border-left-width", "6px");
    await expect(bar).toHaveCSS("animation-name", "none");
    // Ignoring it is still fine: the next row's editor opens without touching the bar.
    await reviewRows(page, description).nth(0).getByTestId("transaction-category-button").click();
    await expect(bar).toBeVisible();
  });

  test("the offer opening above a short, unscrolled list keeps the edited row where it was (#2350)", async ({ page }) => {
    // A tall window and few rows: the page is at the top and can't scroll, the case #691's scroll anchoring never covered.
    await page.setViewportSize({ width: 1280, height: 1600 });
    const { description, newCategory } = await seed(page, "unscrolled", 1);
    const row = reviewRows(page, description).first();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await row.getByTestId("transaction-category-button").click();
    const select = row.getByTestId("txn-row-select");
    await expect(select.locator(`option[value="${newCategory}"]`)).toHaveCount(1);
    await select.selectOption(newCategory);
    const topBefore = (await row.boundingBox())!.y;

    await row.getByTestId("txn-row-save").click();
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();
    await expect(groupRows(page, newCategory, description).first()).toBeVisible();

    expect(Math.abs((await reviewRows(page, description).first().boundingBox())!.y - topBefore)).toBeLessThan(2);
  });

  test("offers the rule with a trimmed pattern; Always do this moves the rows, Undo brings them back", async ({
    page,
  }) => {
    const { description, oldCategory, newCategory } = await seed(page, "always");
    await changeCategory(page, description, 0, newCategory);

    const bar = page.getByTestId("rule-offer-bar");
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute("role", "region");
    await expect(bar).toHaveAttribute("aria-live", "polite");
    await expect(page.getByTestId("rule-offer-pattern")).toHaveValue(/^VONS #2103/);
    await expect(page.getByTestId("rule-offer-count")).toHaveText("2 other transactions will change.");
    await expect(page.getByTestId("rule-offer-always")).not.toBeFocused();

    // The row shows its new category after the view reloaded; the bar stayed.
    await expect(groupRows(page, newCategory, description)).toHaveCount(1);
    await expect(groupRows(page, oldCategory, description)).toHaveCount(2);

    await page.getByTestId("rule-offer-pattern").fill(description);
    await expect(page.getByTestId("rule-offer-count")).toHaveText("2 other transactions will change.");
    await page.getByTestId("rule-offer-always").click();

    await expect(page.getByTestId("rule-notice")).toContainText("Rule saved. 2 changed.");
    await expect(bar).toHaveCount(0);
    await expect(groupRows(page, oldCategory, description)).toHaveCount(0);
    await expect(groupRows(page, newCategory, description)).toHaveCount(3);

    await page.getByTestId("rule-notice-undo").click();

    await expect(page.getByTestId("rule-notice")).toHaveText(
      `Rule undone. 2 back to ${oldCategory}.`,
    );
    await expect(groupRows(page, oldCategory, description)).toHaveCount(2);
    await expect(groupRows(page, newCategory, description)).toHaveCount(1);
  });

  test("the bar survives the reload that re-renders the view", async ({ page }) => {
    const { description, newCategory } = await seed(page, "reload");
    await changeCategory(page, description, 0, newCategory);
    await expect(groupRows(page, newCategory, description)).toHaveCount(1);
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();

    await page.getByTestId("rule-offer-always").click();
    await expect(page.getByTestId("rule-notice")).toContainText("Rule saved. 2 changed.");
  });

  test("Escape in the bar and Just this one dismiss it without a rule", async ({ page }) => {
    const { description, newCategory } = await seed(page, "dismiss");
    await changeCategory(page, description, 0, newCategory);
    await page.getByTestId("rule-offer-pattern").focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);

    await changeCategory(page, description, 0, newCategory);
    await page.getByTestId("rule-offer-once").click();
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
    await expect(page.getByTestId("rule-notice")).toHaveCount(0);
  });

  test("changing another row's category replaces the bar; Uncategorized clears it", async ({ page }) => {
    const { description, newCategory, stamp } = await seed(page, "second");
    const third = `E2E-768 Third ${stamp}`;
    await createCategory(page, third);
    await page.reload();
    await page.waitForLoadState("networkidle");

    await changeCategory(page, description, 0, newCategory);
    await expect(page.getByTestId("rule-offer-bar")).toContainText(`as ${newCategory}?`);

    const next = groupRows(page, "Uncategorized", description).nth(0);
    await next.getByTestId("transaction-category-button").click();
    await next.getByTestId("txn-row-select").selectOption(third);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      next.getByTestId("txn-row-save").click(),
    ]);
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(1);
    await expect(page.getByTestId("rule-offer-bar")).toContainText(`as ${third}?`);

    // A change to Uncategorized has nothing to offer, and the earlier offer is not left standing.
    await changeCategory(page, description, 0, "Uncategorized");
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test("a failed offer request leaves the edit standing and shows nothing", async ({ page }) => {
    const { description, newCategory } = await seed(page, "offerfail");
    await page.route("**/api/category-rules/offer*", (route) => route.fulfill({ status: 500, body: "" }));

    const row = reviewRows(page, description).nth(0);
    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-select").selectOption(newCategory);
    await row.getByTestId("txn-row-save").click();

    await expect(groupRows(page, newCategory, description)).toHaveCount(1);
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test("pins at the bottom of the viewport at phone width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const { description, newCategory } = await seed(page, "phone");
    await changeCategory(page, description, 0, newCategory);

    const bar = page.getByTestId("rule-offer-bar");
    await expect(bar).toBeVisible();
    const box = (await bar.boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(800 - 100);
    expect(box.y + box.height).toBeLessThanOrEqual(800);
  });

  test("does not cover the bulk bar when both show", async ({ page }) => {
    const { description, newCategory } = await seed(page, "stack");
    await changeCategory(page, description, 0, newCategory);
    await reviewRows(page, description).nth(0).locator("input.transaction-checkbox").check();

    const offer = (await page.getByTestId("rule-offer-bar").boundingBox())!;
    const bulk = (await page.getByTestId("bulk-actions-bar").boundingBox())!;
    expect(bulk.y).toBeGreaterThanOrEqual(offer.y + offer.height - 1);
  });
});
