import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #1886: Cash Status says when fi-fore's cash and the bank's balance differ, on Home and Days, and links to Accounts.
// Dates are relative to the server's today so the case holds on any day: opening on the 1st, a deposit the bank never shows, today's balance.

function seedCheckingOffBy250(dbPath: string, pendingTotal: number): void {
  const db = new Database(dbPath);
  try {
    db.exec("DELETE FROM reconciliation_matches; DELETE FROM transactions; DELETE FROM bank_balance_snapshots; DELETE FROM bank_live_connections; DELETE FROM accounts;");
    const accountId = db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')").run().lastInsertRowid;
    db.prepare(
      "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at) VALUES (?, 'simplefin', 'EXT-CHK', 'connected', CURRENT_TIMESTAMP)",
    ).run(accountId);
    db.prepare(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (date('now', 'localtime', 'start of month'), ?, 'Refund', 250, 'Misc')",
    ).run(accountId);
    db.prepare(
      `INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, opening_balance, recorded_on, pending_total, pending_count)
       VALUES (?, date('now', 'localtime', 'start of month', '-1 day'), 4000, 4000, date('now', 'localtime', 'start of month', '-1 day'), 0, 0),
              (?, date('now', 'localtime'), 4000, NULL, date('now', 'localtime'), ?, ?)`,
    ).run(accountId, accountId, pendingTotal, pendingTotal === 0 ? 0 : 1);
  } finally {
    db.close();
  }
}

for (const [name, path, section] of [
  ["Check-in", "/days?tab=cash", "cash-status-section"],
] as const) {
  test.describe(`Cash Status bank gap on ${name} (#1886)`, () => {
    test.beforeEach(async ({ page }) => {
      await seedOnboardedHousehold(page);
    });

    test("names the account, both figures and the gap, and links to its account page (#2470)", async ({ page, workerDbPath }) => {
      seedCheckingOffBy250(workerDbPath, 0);
      await page.goto(path);

      const line = page.getByTestId(section).getByTestId("cash-gap-item");
      await expect(line).toHaveText("fi-fore $4,250.00 · bank $4,000.00 · $250.00 apart on Checking");
      await withHtmxSwap(page, () => line.getByRole("link", { name: "Checking" }).click());
      await expect(page).toHaveURL(/\/api\/accounts\/\d+$/);
      await expect(page.getByText("Bank says $4,000.00 · $250.00 less")).toBeVisible();
    });

    test("says nothing when pending explains the whole gap", async ({ page, workerDbPath }) => {
      seedCheckingOffBy250(workerDbPath, -250);
      await page.goto(path);

      const card = page.getByTestId(section);
      await expect(card.getByTestId("pending-spend-item")).toContainText("Excludes $250.00 pending on Checking");
      await expect(card.getByTestId("cash-gap")).toHaveCount(0);
    });
  });
}
