import { test, expect } from "./fixtures";
import { categoryIdByName, createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";

// #2477 controller lifecycle: data-action only, one binding across htmx swaps, pickers still open after a swap.

test.describe("Categories controller lifecycle (#2477)", () => {
  let name: string;

  test.beforeEach(async ({ page }) => {
    name = `Lathe ${Date.now()}`;
    await createCategory(page, name, await categoryIdByName(page, "Expense"));
    await createTransaction(page, { date: `${getCurrentMonth()}-02`, description: `TURN ${name}`, amount: -9, category: name });
    await page.goto("/api/categories");
  });

  test("the page carries data-action and no inline handlers", async ({ page }) => {
    await expect(page.locator('[data-controller="category-edit"]')).toHaveAttribute("data-bound", "true");
    await expect(page.locator('[data-controller="category-edit"] [onclick], [data-controller="category-edit"] [onchange]')).toHaveCount(0);
    await expect(page.getByTestId("category-bucket-button").first()).toHaveAttribute("data-action", "category-bucket-edit");
  });

  test("repeated init after htmx swaps opens one picker, not two", async ({ page }) => {
    await page.evaluate(() => {
      for (let i = 0; i < 3; i += 1) document.dispatchEvent(new Event("htmx:afterSwap"));
    });
    const row = page.locator(`[data-testid="category-row"][data-category-name="${name}"]`);

    await row.getByTestId("category-bucket-button").click();

    await expect(row.getByTestId("category-picker")).toHaveCount(1);
    await row.getByTestId("category-picker-cancel").click();
    await expect(row.getByTestId("category-picker")).toHaveCount(0);
    await expect(row.getByTestId("category-bucket-button")).toBeFocused();
  });

  test("after a Show swap the new rows still open their pickers", async ({ page }) => {
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("show=all")),
      page.getByTestId("categories-show").getByRole("button", { name: /All/ }).click(),
    ]);
    await page.getByTestId("categories-show").getByRole("button", { name: /In use/ }).click();
    const row = page.locator(`[data-testid="category-row"][data-category-name="${name}"]`);
    await expect(row).toHaveCount(1);

    await row.getByTestId("category-bucket-button").click();

    await expect(row.getByTestId("category-picker")).toBeVisible();
  });

  test("Escape closes an open picker back onto its pencil", async ({ page }) => {
    const row = page.locator(`[data-testid="category-row"][data-category-name="${name}"]`);
    await row.getByTestId("category-bucket-button").click();
    await expect(row.getByTestId("category-picker-select")).toBeFocused();

    await page.keyboard.press("Escape");

    await expect(row.getByTestId("category-picker")).toHaveCount(0);
    await expect(row.getByTestId("category-bucket-button")).toBeFocused();
  });

  // #2478: Merge into… goes through the same picker; repeated init must not post the merge twice.
  test("after repeated init, Merge into… opens one picker and merges once", async ({ page }) => {
    const target = `Bench ${Date.now()}`;
    await createCategory(page, target, await categoryIdByName(page, "Expense"));
    await page.goto("/api/categories?show=all");
    await page.evaluate(() => {
      for (let i = 0; i < 3; i += 1) document.dispatchEvent(new Event("htmx:afterSwap"));
    });
    let merges = 0;
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/api\/categories\/\d+\/merge$/.test(r.url())) merges += 1;
    });
    const row = page.locator(`[data-testid="category-row"][data-category-name="${name}"]`);

    await row.getByRole("button", { name: `Other actions for ${name}` }).click();
    await row.getByTestId("category-merge").click();
    await expect(row.getByTestId("category-picker")).toHaveCount(1);
    await row.getByTestId("category-picker-select").selectOption({ label: target });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/merge")),
      row.getByTestId("category-picker-save").click(),
    ]);

    await expect(page.getByTestId("undo-notice")).toContainText(`Merged ${name} into ${target}`);
    expect(merges).toBe(1);
  });
});
