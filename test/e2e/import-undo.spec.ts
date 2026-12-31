import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { accountRow, accountRowAction } from "./helpers/accounts";
import { csvFile, importFileFor, seedImportAccountRecord } from "./helpers/import";

// #1114: a file import's notice offers Undo, which removes exactly the rows it added.
function csv(stamp: string, rows: Array<[string, string, number]>) {
  return csvFile(["Date,Description,Category,Amount", ...rows.map(([date, description, amount]) => `${date},"${description} ${stamp}",Groceries,${amount}`)]);
}

async function undoImport(page: Page): Promise<void> {
  const undo = page.getByTestId("import-result-notice").getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  await Promise.all([page.waitForResponse((r) => /\/api\/import-batches\/\d+\/undo$/.test(r.url())), undo.click()]);
}

test.describe("Undo a file import (#1114)", () => {
  test("Undo after a CSV import removes the rows it added, with no confirm", async ({ page }) => {
    const account = await seedImportAccountRecord(page, "Undo Checking", "cash");
    await importFileFor(page, account.name, csv(`${Date.now()}`, [["2026-03-14", "Rent", -900], ["2026-03-15", "Coffee", -4]]), `/api/import?select=${account.id}`);
    await undoImport(page);

    await expect(page.getByTestId("import-undone")).toHaveText("Removed the 2 transactions this import added.");
    await expect(page.getByTestId("import-added")).toHaveCount(0);
    await page.goto("/api/accounts");
    await expect(accountRow(page, account.name)).toContainText("No transactions yet");
  });

  test("Undo after Add older history takes the account back to where it started (#1113)", async ({ page }) => {
    const account = await seedImportAccountRecord(page, "Undo Checking", "cash");
    const stamp = `${Date.now()}`;
    await importFileFor(page, account.name, csv(stamp, [["2026-03-14", "Recent", -20]]), `/api/import?select=${account.id}`);

    await page.goto("/api/accounts");
    await withHtmxSwap(page, () => accountRowAction(page, account.name, "Import older history"));
    await expect(page.getByTestId("import-history-hint")).toBeVisible();
    await importFileFor(page, account.name, csv(stamp, [["2025-01-04", "Old", -5], ["2026-03-14", "Recent", -20]]), null);
    await expect(page.getByTestId("import-history-result")).toContainText("Added 1 transaction");
    await undoImport(page);

    await expect(page.getByTestId("import-undone")).toHaveText("Removed the transaction this import added.");
    await page.goto("/api/accounts");
    await expect(page.getByTestId(`account-history-range-${account.id}`)).toContainText("Mar 2026 →");
  });

  test("the Import window offers the same Undo", async ({ page }) => {
    const account = await seedImportAccountRecord(page, "Undo Checking", "cash");
    await importFileFor(page, account.name, csv(`${Date.now()}`, [["2026-03-14", "Rent", -900]]), `/api/import?standalone=true&select=${account.id}`);
    await undoImport(page);

    await expect(page.getByTestId("import-undone")).toHaveText("Removed the transaction this import added.");
  });
});
