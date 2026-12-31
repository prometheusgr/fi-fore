import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import { createCategory, createTransaction, getPreviousMonth } from "./helpers/test-data";

// #1481: public/transaction-row-controller.js follows the controller lifecycle (AGENTS.md).

const MONTH = getPreviousMonth();

async function seed(page: Page) {
  const stamp = Date.now();
  const category = `E2E-1481-LC-${stamp}`;
  const other = `E2E-1481-LC-other-${stamp}`;
  await createCategory(page, category);
  await createCategory(page, other);
  const spend = await createTransaction(page, { date: `${MONTH}-05`, description: `Lifecycle ${stamp}`, amount: -20, category });
  const res = await page.request.post("/api/reconciliation/data/bulk-mark-reviewed", {
    data: { transaction_ids: [spend.id], month: MONTH },
  });
  expect(res.ok()).toBe(true);
  return { stamp, other, id: spend.id };
}

async function openReviewed(page: Page): Promise<Locator> {
  const list = page.getByTestId("reviewed-items");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}/reviewed`)),
    list.locator("summary").click(),
  ]);
  await expect(list.getByTestId("reviewed-rows")).toBeVisible();
  return list;
}

async function gotoDays(page: Page) {
  await page.goto(`/days?month=${MONTH}&tab=review`);
  await page.waitForLoadState("networkidle");
}

test.describe("Transaction row controller lifecycle (#1481)", () => {
  test("a repeated init and an htmx swap bind once: one Save sends one request", async ({ page }) => {
    const { stamp, other } = await seed(page);
    await gotoDays(page);
    await page.evaluate(() => {
      const w = window as AppWindow;
      w.TransactionRowController!.init();
      w.TransactionRowController!.init();
      document.dispatchEvent(new CustomEvent("htmx:afterSwap"));
    });
    const list = await openReviewed(page);
    const row = list.getByTestId("txn-row").filter({ hasText: `Lifecycle ${stamp}` });

    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().includes("/category")) patches += 1;
    });
    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-picker").getByLabel("Category", { exact: true }).selectOption(other);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/transaction-rows/") && !r.url().includes("picker")),
      row.getByTestId("txn-row-save").click(),
    ]);

    await expect(list.getByTestId("txn-row").filter({ hasText: `Lifecycle ${stamp}` }).locator('[data-fact="category"] .txn-row-value')).toHaveText(other);
    expect(patches).toBe(1);
    await expect(list.getByTestId("txn-row-picker")).toHaveCount(0);
  });

  test("after Days re-renders Needs Review by htmx, a reloaded row still edits", async ({ page }) => {
    const { stamp } = await seed(page);
    await gotoDays(page);
    await page.evaluate(() => (window as AppWindow).ReconciliationController.reloadView());
    await expect(page.getByTestId("reviewed-items")).toBeVisible();
    const list = await openReviewed(page);
    const row = list.getByTestId("txn-row").filter({ hasText: `Lifecycle ${stamp}` });

    await row.getByTestId("transaction-category-button").click();
    await expect(row.getByTestId("txn-row-picker")).toHaveCount(1);
    await row.getByTestId("txn-row-cancel").click();
    await expect(row.getByTestId("txn-row-picker")).toHaveCount(0);
  });

  test("one picker per row: opening it again replaces it", async ({ page }) => {
    const { stamp } = await seed(page);
    await gotoDays(page);
    const list = await openReviewed(page);
    const row = list.getByTestId("txn-row").filter({ hasText: `Lifecycle ${stamp}` });

    await row.getByTestId("transaction-category-button").click();
    await expect(row.getByTestId("txn-row-picker")).toHaveCount(1);
    await row.getByTestId("transaction-category-button").click();
    await expect(row.getByTestId("txn-row-picker").getByTestId("select-search-input").first()).toBeFocused();
    await expect(row.getByTestId("txn-row-picker")).toHaveCount(1);
    await expect(row.getByTestId("txn-row-picker").getByTestId("select-search-input")).toHaveCount(2);
  });

  test("transaction:updated from elsewhere on the page refreshes the row that holds it", async ({ page }) => {
    const { stamp, other, id } = await seed(page);
    await gotoDays(page);
    const list = await openReviewed(page);
    const res = await page.request.patch(`/api/transactions/${id}/category`, { data: { category: other } });
    expect(res.ok()).toBe(true);

    await page.evaluate((transactionId) => {
      document.dispatchEvent(new CustomEvent("transaction:updated", { detail: { transactionId: String(transactionId) } }));
    }, id);

    await expect(list.getByTestId("txn-row").filter({ hasText: `Lifecycle ${stamp}` }).locator('[data-fact="category"] .txn-row-value')).toHaveText(other);
  });

  test("Needs Review rows bind once across inits and an htmx re-render: one bucket Save sends one request (#2046)", async ({
    page,
  }) => {
    const stamp = Date.now();
    const category = `E2E-2046-LC-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${MONTH}-07`, description: `Open lifecycle ${stamp}`, amount: -9, category });
    await gotoDays(page);
    await page.evaluate(async () => {
      const w = window as AppWindow;
      w.TransactionRowController!.init();
      await w.ReconciliationController.reloadView();
      w.TransactionRowController!.init();
      document.dispatchEvent(new CustomEvent("htmx:afterSwap"));
    });
    const row = page
      .locator('#needs-review-section [data-testid="txn-row"][data-surface="needs-review"]')
      .filter({ hasText: `Open lifecycle ${stamp}` });

    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().includes("/budget-category")) patches += 1;
    });
    await row.getByTestId("transaction-bucket-button").click();
    await expect(row.getByTestId("txn-row-picker")).toHaveCount(1);
    await row.getByTestId("txn-row-picker").getByLabel("Bucket", { exact: true }).selectOption({ index: 1 });
    await row.getByLabel("This charge only").check();
    // Needs Review re-renders in place after any edit: the row may change group (#2338).
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}`)),
      row.getByTestId("txn-row-save").click(),
    ]);

    await expect(row.locator(".txn-row-override")).toHaveText("Override");
    expect(patches).toBe(1);
    await expect(row.getByTestId("transaction-bucket-button")).toBeFocused();
  });

  test("a row's Other menu toggles once across inits and an htmx re-render (#2338)", async ({ page }) => {
    const stamp = Date.now();
    const category = `E2E-2338-LC-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${MONTH}-07`, description: `Menu lifecycle ${stamp}`, amount: -9, category });
    await gotoDays(page);
    await page.evaluate(async () => {
      const w = window as AppWindow;
      w.TransactionRowController!.init();
      await w.ReconciliationController.reloadView();
      w.TransactionRowController!.init();
      document.dispatchEvent(new CustomEvent("htmx:afterSwap"));
    });
    const row = page.getByTestId("txn-row").filter({ hasText: `Menu lifecycle ${stamp}` });
    const other = row.getByRole("button", { name: "Other" });

    await other.click();
    await expect(row.getByRole("menu")).toBeVisible();
    await other.click();
    await expect(row.getByRole("menu")).toBeHidden();
    await expect(other).toBeFocused();
  });

  test("Needs Review rows carry no inline handlers", async ({ page }) => {
    const stamp = Date.now();
    const category = `E2E-2046-LC-inline-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${MONTH}-07`, description: `Inline ${stamp}`, amount: -9, category });
    await gotoDays(page);

    const inline = await page.locator("#needs-review-section").evaluate((root) =>
      [...root.querySelectorAll('[data-testid="txn-row"] *')].some((el) =>
        [...el.attributes].some((a) => a.name.startsWith("on")),
      ),
    );
    expect(inline).toBe(false);
    await expect(page.locator('#needs-review-section [data-testid="txn-row"] [data-action="txn-row-edit"]').first()).toBeVisible();
  });

  test("rows carry no inline handlers and act through data-action", async ({ page }) => {
    await seed(page);
    await gotoDays(page);
    const list = await openReviewed(page);

    const inline = await list.getByTestId("reviewed-rows").evaluate((root) =>
      [...root.querySelectorAll("*")].some((el) => [...el.attributes].some((a) => a.name.startsWith("on"))),
    );
    expect(inline).toBe(false);
    await expect(list.locator('[data-testid="txn-row"] [data-action="txn-row-edit"]').first()).toBeVisible();
  });
});
