import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { csvFile, importFileFor } from "./helpers/import";

// #1997 (with #1989): a first CSV import of older history leaves a SimpleFIN-linked account at the bank's figure.

function seedLinkedChecking(dbPath: string): void {
  const db = new Database(dbPath);
  try {
    db.pragma("busy_timeout = 5000");
    db.exec("DELETE FROM reconciliation_matches; DELETE FROM transactions; DELETE FROM bank_balance_snapshots; DELETE FROM bank_live_connections; DELETE FROM accounts;");
    const accountId = db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')").run().lastInsertRowid;
    db.prepare(
      "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at) VALUES (?, 'simplefin', 'EXT-CHK-1997', 'connected', CURRENT_TIMESTAMP)",
    ).run(accountId);
    db.prepare(
      `INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, opening_balance, recorded_on, pending_total, pending_count)
       VALUES (?, date('now', 'localtime'), 4000, 4000, date('now', 'localtime'), 0, 0)`,
    ).run(accountId);
  } finally {
    db.close();
  }
}

test.describe("CSV history import onto a bank-linked account (#1997)", () => {
  test("Current Cash keeps the bank's figure and the Accounts check still matches", async ({ page, workerDbPath }) => {
    await seedOnboardedHousehold(page);
    seedLinkedChecking(workerDbPath);

    await importFileFor(page, "Checking", csvFile(["Date,Description,Category,Amount", "2025-03-01,Old rent,Rent,-700", "2025-04-01,Old groceries,Groceries,-500"], "last-year.csv"));
    await expect(page.getByTestId("import-result-notice")).toContainText("2 added to Checking");

    await page.goto("/days?tab=cash");
    await expect(page.getByTestId("cash-position-section").getByTestId("current-cash-open")).toHaveText("$4,000.00");
    await expect(page.getByTestId("cash-gap-item")).toHaveCount(0);

    await page.goto("/api/accounts");
    await expect(page.locator('[data-testid^="account-tag-"]')).toHaveText("Starting balance from the bank");
  });
});
