import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { accountRow, accountRowAction } from "./helpers/accounts";
import { chooseImportFile, csvFile, importFileFor, seedImportAccountRecord, swapStep } from "./helpers/import";

// #1113: take an account further back in time from a CSV, without flooding Needs Review.
function csv(stamp: string, rows: Array<[string, string, number]>) {
  return csvFile(["Date,Description,Category,Amount", ...rows.map(([date, description, amount]) => `${date},"${description} ${stamp}",Groceries,${amount}`)]);
}

test.describe("Add older history (#1113)", () => {
  test("an account row opens the import set to that account, and old rows skip Needs Review", async ({ page }) => {
    const account = await seedImportAccountRecord(page, "History Checking", "cash");
    const stamp = `${Date.now()}`;
    await importFileFor(page, account.name, csv(stamp, [["2026-03-14", "Recent", -20]]), `/api/import?select=${account.id}`);

    await page.goto("/api/accounts");
    await expect(page.getByTestId(`account-history-range-${account.id}`)).toContainText("Mar 2026 →");
    await withHtmxSwap(page, () => accountRowAction(page, account.name, "Import older history"));
    await expect(page.getByTestId("import-history-hint")).toHaveText("Download from your bank from any date up to Mar 13, 2026. Overlap is skipped.");

    await importFileFor(
      page,
      account.name,
      csv(stamp, [
        ["2025-01-04", "Old", -5],
        ["2026-02-27", "Older", -7],
        ["2026-03-14", "Recent", -20],
      ]),
      null,
    );
    await expect(page.getByTestId("import-history-result")).toHaveText("Added 2 transactions, Jan 2025 → Feb 2026. 0 in Needs Review.");

    await page.goto("/api/accounts");
    await expect(page.getByTestId(`account-history-range-${account.id}`)).toContainText("Jan 2025 →");
  });

  test("a file with no rows for the account says so, naming the account (#1148)", async ({ page }) => {
    const account = await seedImportAccountRecord(page, "History Checking", "cash");
    const other = await seedImportAccountRecord(page, "Other Checking", "cash");
    const stamp = `${Date.now()}`;
    await importFileFor(page, account.name, csv(stamp, [["2026-03-14", "Recent", -20]]), `/api/import?select=${account.id}`);

    await page.goto("/api/accounts");
    await withHtmxSwap(page, () => accountRowAction(page, account.name, "Import older history"));
    await expect(page.getByTestId("import-history-hint")).toBeVisible();

    const otherAccounts = csvFile(["Date,Account,Description,Category,Amount", `2025-01-04,"Brokerage ${stamp}","Fee ${stamp}",Fees,-5`, `2025-01-05,"Savings ${stamp}","Interest ${stamp}",Interest,2`]);
    await chooseImportFile(page, otherAccounts);
    for (const index of [0, 1]) await page.getByTestId(`account-match-${index}`).selectOption(String(other.id));
    await swapStep(page, () => page.getByTestId("account-match-next").click());
    await expect(page.getByTestId("import-history-no-rows")).toHaveText(`That file has no rows for ${account.name}. Check the date range you downloaded.`);
  });

  test("an account with no transactions offers no history button", async ({ page }) => {
    const account = await seedImportAccountRecord(page, "History Checking", "cash");
    await page.goto("/api/accounts");

    const row = accountRow(page, account.name);
    await expect(row).toContainText("No transactions yet");
    await expect(row.locator('[data-testid^="account-add-history-"]')).toHaveCount(0);
  });
});
