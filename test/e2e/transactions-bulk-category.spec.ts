import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2774: bulk set category and bucket on selected transactions.

interface Seeded {
  original: string;
  target: string;
  descriptions: string[];
}

async function seed(page: Page): Promise<Seeded> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const original = `E2E-BulkOrig-${stamp}`;
  const target = `E2E-BulkTarget-${stamp}`;
  await createCategory(page, original);
  await createCategory(page, target);

  const month = getCurrentMonth();
  const descriptions: string[] = [];
  for (const day of ["05", "06", "07"]) {
    const description = `E2E-BulkCat-${day}-${stamp}`;
    await createTransaction(page, { date: `${month}-${day}`, description, amount: -40, category: original });
    descriptions.push(description);
  }

  // Seed default 50/30/20 budget rule by visiting the config page
  await page.request.get("/budget-rules/config");

  return { original, target, descriptions };
}

const rowOf = (page: Page, description: string) => page.getByTestId("txn-row").filter({ hasText: description });
const bar = (page: Page) => page.getByTestId("txn-bulk-bar");

test.describe("Transactions bulk category and bucket (#2774)", () => {
  test("select rows, set category, then undo", async ({ page }) => {
    const { original, target } = await seed(page);
    await page.goto(`/api/transactions?category=${encodeURIComponent(original)}&limit=50`);
    await expect(page.getByTestId("txn-row")).toHaveCount(3);

    await page.getByLabel("Select all on this page").check();
    await expect(bar(page)).toBeVisible();

    await page.getByTestId("txn-bulk-category").selectOption({ label: target });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/transactions/bulk/category") && r.request().method() === "POST" && !r.url().includes("/restore")),
      bar(page).getByRole("button", { name: "Set category" }).click(),
    ]);
    await expect(page.getByTestId("undo-notice")).toContainText(`Set category to "${target}" on 3 transactions.`);

    // Undo puts the original category back
    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await page.goto(`/api/transactions?category=${encodeURIComponent(original)}&limit=50`);
    await expect(page.getByTestId("txn-row")).toHaveCount(3);
  });

  test("select rows, set bucket, then undo", async ({ page }) => {
    const { original, descriptions } = await seed(page);
    await page.goto(`/api/transactions?category=${encodeURIComponent(original)}&limit=50`);
    await expect(page.getByTestId("txn-row")).toHaveCount(3);

    await rowOf(page, descriptions[0]).getByRole("checkbox").check();
    await expect(bar(page)).toBeVisible();

    await page.getByTestId("txn-bulk-bucket").selectOption({ label: "Wants" });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/transactions/bulk/bucket") && r.request().method() === "POST" && !r.url().includes("/restore")),
      bar(page).getByRole("button", { name: "Set bucket" }).click(),
    ]);
    await expect(page.getByTestId("undo-notice")).toContainText('Set bucket to "Wants" on 1 transaction.');

    // Undo clears the override
    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
  });

  test("shows error when no category chosen", async ({ page }) => {
    const { original } = await seed(page);
    await page.goto(`/api/transactions?category=${encodeURIComponent(original)}&limit=50`);
    await page.getByLabel("Select all on this page").check();
    await bar(page).getByRole("button", { name: "Set category" }).click();
    await expect(page.getByTestId("txn-bulk-error")).toContainText("Choose a category first");
  });
});
