import type { Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";

/**
 * #486: a transaction's category can be changed in place from a Needs Review row.
 * The picker reuses PATCH /api/transactions/:id/category, so original_category stays.
 */

const MONTH = getCurrentMonth();
const VIEW = '[data-testid="category-view"]';

test.describe("Needs Review - change a transaction's category", () => {
  async function seed(page: Page, label: string, url = `/days?month=${MONTH}&tab=review`) {
    const stamp = `${label}-${Date.now()}`;
    const oldCategory = `E2E-486 Old ${stamp}`;
    const newCategory = `E2E-486 New ${stamp}`;
    await createCategory(page, oldCategory);
    await createCategory(page, newCategory);
    const transaction = await createTransaction(page, {
      date: `${MONTH}-06`,
      description: `Txn ${stamp}`,
      amount: -18,
      category: oldCategory,
    });
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    return { stamp, oldCategory, newCategory, transaction };
  }

  const needsReviewRow = (page: Page, description: string) =>
    page
      .locator("#needs-review-section .unmatched-transaction-row")
      .filter({ hasText: description });

  const categoryRow = (page: Page, category: string) =>
    page.locator(`${VIEW} [data-testid="category-row"]`).filter({ hasText: category });

  /** Open the picker on a row and pick a category; returns once the select holds it. */
  async function pickCategory(page: Page, row: ReturnType<typeof needsReviewRow>, category: string) {
    await row.getByTestId("transaction-category-button").click();
    const select = row.getByTestId("txn-row-select");
    await expect(select).toBeVisible();
    await expect(select.locator(`option[value="${category}"]`)).toHaveCount(1);
    await select.selectOption(category);
  }

  function storedCategory(dbPath: string, id: number) {
    const db = new Database(dbPath, { readonly: true });
    try {
      return db
        .prepare("SELECT category, original_category FROM transactions WHERE id = ?")
        .get(id) as { category: string; original_category: string } | undefined;
    } finally {
      db.close();
    }
  }

  test("changing the category updates the row and both categories in the Categories section", async ({
    page,
  }) => {
    // Reconciliation shows Needs Review and Categories together; on Days they are separate tabs (#2336).
    const { stamp, oldCategory, newCategory, transaction } = await seed(page, "change", `/api/reconciliation/${MONTH}`);
    const row = needsReviewRow(page, `Txn ${stamp}`);
    await expect(row).toHaveCount(1);

    await expect(row.locator('[data-fact="category"] .txn-row-value')).toHaveText(oldCategory);

    // The Categories section counts the transaction under the old category.
    await expect(categoryRow(page, oldCategory).getByTestId("category-charges")).toHaveText("1");
    await expect(categoryRow(page, newCategory)).toHaveCount(0);

    await pickCategory(page, row, newCategory);

    const patched = page.waitForResponse(
      (r) =>
        r.url().includes(`/api/transactions/${transaction.id}/category`) &&
        r.request().method() === "PATCH",
    );
    await row.getByTestId("txn-row-save").click();
    const response = await patched;
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON()).toEqual({ category: newCategory });

    // The row keeps its place in Needs Review and now shows the new category.
    await expect(row.locator('[data-fact="category"] .txn-row-value')).toHaveText(newCategory);

    // Both categories follow: the old one loses the charge, the new one gains it.
    await expect(categoryRow(page, oldCategory)).toHaveCount(0);
    await expect(categoryRow(page, newCategory).getByTestId("category-charges")).toHaveText("1");
    await expect(categoryRow(page, newCategory).getByTestId("category-open")).toHaveText("1 open");
  });

  test("saving repaints only the sections it changes: no page swap, the row stays put, focus on it (#691)", async ({
    page,
  }) => {
    // A short window scrolls the row down, the way a long Needs review list does; the sticky offer then opens over the page, not above the row.
    await page.setViewportSize({ width: 1280, height: 420 });
    const { stamp, newCategory, transaction } = await seed(page, "inplace");
    const row = needsReviewRow(page, `Txn ${stamp}`);
    await row.evaluate((el) => el.scrollIntoView({ block: "end" }));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    // A full reload re-renders #main's children, so the tab bar loses this mark; an in-place refresh keeps it.
    await page.locator('[data-controller="days-tabs"]').evaluate((el) => el.setAttribute("data-e2e-kept", "yes"));
    await pickCategory(page, row, newCategory);
    // Opening the picker may scroll to show its list (#2284); saving must not move the row.
    const topBefore = (await row.boundingBox())!.y;
    const repainted = page.waitForResponse(
      (r) => r.url().includes(`/api/needs-review/${MONTH}`) && r.request().method() === "GET",
    );
    await row.getByTestId("txn-row-save").click();
    await repainted;
    // Focus returns to the row's button only once the repaint has swapped the row back in.
    await expect(
      page.locator(`#needs-review-section [data-transaction-id="${transaction.id}"] [data-testid="transaction-category-button"]`),
    ).toBeFocused();
    await expect(row.locator('[data-fact="category"] .txn-row-value')).toHaveText(newCategory);

    await expect(page.locator('[data-controller="days-tabs"]')).toHaveAttribute("data-e2e-kept", "yes");
    // The Always categorize offer opens above the list; the row keeps its place on screen.
    expect(Math.abs((await row.boundingBox())!.y - topBefore)).toBeLessThan(2);
  });

  test("a failed in-place refresh keeps saying the category saved but the view didn't refresh (#691)", async ({
    page,
  }) => {
    const { stamp, newCategory } = await seed(page, "inplace-fail");
    const row = needsReviewRow(page, `Txn ${stamp}`);
    await page.route((url) => url.pathname === `/api/needs-review/${MONTH}`, (route) => route.fulfill({ status: 500, body: "boom" }));

    await pickCategory(page, row, newCategory);
    await row.getByTestId("txn-row-save").click();

    await expect(page.getByText("Category saved, but the view didn't refresh")).toBeVisible();
  });

  test("the original category stays recorded", async ({ page, workerDbPath }) => {
    const { stamp, oldCategory, newCategory, transaction } = await seed(page, "original");
    const row = needsReviewRow(page, `Txn ${stamp}`);

    await pickCategory(page, row, newCategory);
    await row.getByTestId("txn-row-save").click();
    await expect(row.locator('[data-fact="category"] .txn-row-value')).toHaveText(newCategory);

    expect(storedCategory(workerDbPath, transaction.id)).toEqual({
      category: newCategory,
      original_category: oldCategory,
    });
  });

  test("a failed save shows a readable message in the row and leaves it unchanged", async ({
    page,
    workerDbPath,
  }) => {
    const { stamp, oldCategory, newCategory, transaction } = await seed(page, "fail");
    const row = needsReviewRow(page, `Txn ${stamp}`);

    await page.route("**/api/transactions/*/category", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ success: false, error: { message: "Category is required" } }),
      }),
    );

    await pickCategory(page, row, newCategory);
    await row.getByTestId("txn-row-save").click();

    await expect(row.getByTestId("txn-row-error")).toContainText(
      "Category is required",
    );
    // The row still shows the category it had.
    await expect(row.getByTestId("txn-row-select")).toHaveValue(oldCategory);
    expect(storedCategory(workerDbPath, transaction.id)?.category).toBe(oldCategory);
  });

  test("a new category can be created from the row and applied to it", async ({ page }) => {
    const { stamp } = await seed(page, "new");
    const fresh = `E2E-486 Fresh ${stamp}`;
    const row = needsReviewRow(page, `Txn ${stamp}`);

    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-new-category").click();
    await row.getByTestId("txn-row-new-name").fill(fresh);
    await row.getByTestId("txn-row-new-add").click();

    const select = row.getByTestId("txn-row-select");
    await expect(select).toHaveValue(fresh);

    await row.getByTestId("txn-row-save").click();
    await expect(row.locator('[data-fact="category"] .txn-row-value')).toHaveText(fresh);
  });

  test("cancelling the picker leaves the row unchanged", async ({ page, workerDbPath }) => {
    const { stamp, oldCategory, newCategory, transaction } = await seed(page, "cancel");
    const row = needsReviewRow(page, `Txn ${stamp}`);

    await pickCategory(page, row, newCategory);
    await row.getByTestId("txn-row-cancel").click();

    await expect(row.locator('[data-fact="category"] .txn-row-value')).toHaveText(oldCategory);
    await expect(row.getByTestId("txn-row-select")).toHaveCount(0);
    expect(storedCategory(workerDbPath, transaction.id)?.category).toBe(oldCategory);
  });

  // No-break spaces: a select collapses plain ones, which hid the tree (#2284).
  test("the picker shows the category tree, indented", async ({ page }) => {
    const stamp = Date.now();
    const parent = `E2E-486 Parent ${stamp}`;
    const child = `E2E-486 Child ${stamp}`;
    await createCategory(page, parent);
    const list = await page.request.get("/api/categories/list");
    const categories = (await list.json()).data as Array<{
      id: number;
      name: string;
    }>;
    const parentId = categories.find((c) => c.name === parent)?.id;
    expect(parentId).toBeTruthy();
    const created = await page.request.post("/api/categories/quick", {
      data: { name: child, parentId },
    });
    expect(created.ok()).toBeTruthy();

    await createTransaction(page, {
      date: `${MONTH}-06`,
      description: `Tree ${stamp}`,
      amount: -19,
      category: parent,
    });
    await page.goto(`/days?month=${MONTH}&tab=review`);
    await page.waitForLoadState("networkidle");

    const row = needsReviewRow(page, `Tree ${stamp}`);
    await row.getByTestId("transaction-category-button").click();
    const select = row.getByTestId("txn-row-select");
    const option = select.locator(`option[value="${child}"]`);
    await expect(option).toHaveCount(1);
    expect(await option.evaluate((el) => el.textContent)).toBe(`\u00a0\u00a0${child}`);
    expect(await option.evaluate((el) => (el.previousElementSibling as HTMLOptionElement).value)).toBe(parent);
  });

  test("the picker has no inline handlers and works after a reload", async ({ page }) => {
    const { stamp, newCategory } = await seed(page, "inline");
    const row = needsReviewRow(page, `Txn ${stamp}`);

    await row.getByTestId("transaction-category-button").click();
    const inline = await row.evaluate((el) =>
      Array.from(el.querySelectorAll("*")).filter((child) =>
        Array.from(child.attributes).some((a) => a.name.startsWith("on")),
      ).length,
    );
    expect(inline).toBe(0);

    await page.evaluate(() =>
      (window as unknown as { ReconciliationController: { reloadView: () => Promise<boolean> } })
        .ReconciliationController.reloadView(),
    );
    await expect(needsReviewRow(page, `Txn ${stamp}`)).toHaveCount(1);

    await pickCategory(page, needsReviewRow(page, `Txn ${stamp}`), newCategory);
    await expect(needsReviewRow(page, `Txn ${stamp}`).getByTestId("txn-row-select")).toHaveValue(
      newCategory,
    );
  });
});
