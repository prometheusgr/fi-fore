import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #1885: Cash Status says how current its figure is, and on Home and Days names the stale account with its action.

function withDb(dbPath: string, work: (db: Database.Database) => void): void {
  const db = new Database(dbPath);
  try {
    work(db);
  } finally {
    db.close();
  }
}

function seedAccounts(dbPath: string, importedDaysAgo: number): void {
  withDb(dbPath, (db) => {
    db.exec("DELETE FROM reconciliation_matches; DELETE FROM transactions; DELETE FROM bank_live_connections; DELETE FROM accounts;");
    const imported = `datetime('now', '-${importedDaysAgo} days')`;
    db.exec(`INSERT INTO accounts (name, account_type, last_imported_at) VALUES ('Fresh Checking', 'cash', ${imported})`);
  });
}

for (const [name, path, section] of [
  ["Check-in", "/days?tab=cash", "cash-status-section"],
] as const) {
  test.describe(`Cash Status freshness on ${name} (#1885)`, () => {
    test.beforeEach(async ({ page }) => {
      await seedOnboardedHousehold(page);
    });

    test("a recent import says it is as of its day and warns of nothing", async ({ page, workerDbPath }) => {
      seedAccounts(workerDbPath, 1);
      await page.goto(path);

      const card = page.getByTestId(section);
      await expect(card.getByTestId("cash-as-of")).toHaveText(/^Current cash as of [A-Z][a-z]{2} \d{1,2}$/);
      await expect(card.getByTestId("cash-stale")).toHaveCount(0);
    });

    test("an import ten days old names the account and offers Import", async ({ page, workerDbPath }) => {
      seedAccounts(workerDbPath, 10);
      await page.goto(path);

      const line = page.getByTestId(section).getByTestId("cash-stale");
      await expect(line).toContainText("Fresh Checking last imported 10 days ago");
      await withHtmxSwap(page, () => line.getByRole("link", { name: "Import" }).click());
      await expect(page).toHaveURL(/\/api\/import$/);
    });
  });
}
