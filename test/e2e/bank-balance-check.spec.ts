import Database from "better-sqlite3";
import { test, expect } from "./fixtures";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled helper, the day the server counts in
const { toLocalDateString } = require("../../dist/utils/dateUtils");

const ACCOUNTS_PATH = "/api/accounts";
const CONNECTIONS_PATH = "/api/live-connections";

interface Seed {
  name: string;
  spent: number;
  bank: number;
  daysOld?: number;
  opening?: number | null;
  pending?: number;
  laterSpent?: number;
}

// Local day, as the server counts a balance's age; a UTC day is a day off in the evening west of UTC (#2271).
function dayAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return toLocalDateString(date);
}

// Ids date from #748, so nothing another spec seeded can match these names.
function seed(dbPath: string, accounts: Seed[]): Record<string, number> {
  const db = new Database(dbPath);
  const ids: Record<string, number> = {};
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
    for (const [index, account] of accounts.entries()) {
      const id = Number(db.prepare("INSERT INTO accounts (name, account_type) VALUES (?, 'cash')").run(account.name).lastInsertRowid);
      ids[account.name] = id;
      db.prepare("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), 'Seeded row', ?, 'Misc')").run(
        dayAgo(10),
        account.name,
        -account.spent,
      );
      db.prepare(
        "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at) VALUES (?, 'simplefin', ?, 'connected', CURRENT_TIMESTAMP)",
      ).run(id, `E2E-748-${index}`);
      if (account.laterSpent) {
        db.prepare("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), 'After balance date', ?, 'Misc')").run(
          dayAgo(0),
          account.name,
          -account.laterSpent,
        );
      }
      db.prepare(
        "INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, opening_balance, recorded_on, pending_total) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(id, dayAgo(account.daysOld ?? 0), account.bank, account.opening ?? null, dayAgo(0), -(account.pending ?? 0));
    }
  } finally {
    db.close();
  }
  return ids;
}

test.describe("Bank balance check (#748)", () => {
  test("a cash account whose bank balance equals fi-fore's says it matches, on Accounts and Live Connections", async ({ page, workerDbPath }) => {
    const ids = seed(workerDbPath, [{ name: "E2E 748 Match", spent: 200, bank: -200 }]);

    await page.goto(ACCOUNTS_PATH);
    await expect(page.getByTestId(`account-tag-${ids["E2E 748 Match"]}`)).toHaveText("Matches the bank");
    await expect(page.getByTestId(`account-check-${ids["E2E 748 Match"]}`)).toHaveCount(0);
    // The check never rewrites the calculated balance.
    await expect(page.getByTestId(`account-balance-${ids["E2E 748 Match"]}`)).toHaveText("-$200.00");

    await page.goto(CONNECTIONS_PATH);
    await expect(page.getByTestId(`balance-check-${ids["E2E 748 Match"]}`)).toHaveText("Matches your bank");
  });

  test("a gap shows its amount and direction with the hint, on both pages", async ({ page, workerDbPath }) => {
    const ids = seed(workerDbPath, [
      { name: "E2E 748 Lower", spent: 200, bank: -240 },
      { name: "E2E 748 Higher", spent: 200, bank: -80 },
    ]);
    const lower = "Bank balance is $40.00 lower than fi-fore's — a transaction may be missing or double-counted";
    const higher = "Bank balance is $120.00 higher than fi-fore's — a transaction may be missing or double-counted";

    await page.goto(CONNECTIONS_PATH);
    await expect(page.getByTestId(`balance-check-${ids["E2E 748 Lower"]}`)).toHaveText(lower);
    await expect(page.getByTestId(`balance-check-${ids["E2E 748 Higher"]}`)).toHaveText(higher);

    // Accounts (#2469): the row's tag names the bank's figure and the gap, and Check opens its transactions.
    await page.goto(ACCOUNTS_PATH);
    await expect(page.getByTestId(`account-tag-${ids["E2E 748 Lower"]}`)).toHaveText("Bank says -$240.00 · $40.00 less");
    await expect(page.getByTestId(`account-tag-${ids["E2E 748 Higher"]}`)).toHaveText("Bank says -$80.00 · $120.00 more");
    await expect(page.getByTestId(`account-check-${ids["E2E 748 Lower"]}`)).toHaveAttribute("href", `/api/transactions?accountId=${ids["E2E 748 Lower"]}`);
  });

  test("a difference of a cent still matches", async ({ page, workerDbPath }) => {
    const ids = seed(workerDbPath, [{ name: "E2E 748 Cent", spent: 200, bank: -199.99 }]);

    await page.goto(ACCOUNTS_PATH);
    await expect(page.getByTestId(`account-tag-${ids["E2E 748 Cent"]}`)).toHaveText("Matches the bank");
  });

  test("a pending charge or a row dated after the bank's balance-date is not a false gap (#1009)", async ({ page, workerDbPath }) => {
    const ids = seed(workerDbPath, [
      { name: "E2E 1009 Pending", spent: 200, bank: -225, pending: 25 },
      { name: "E2E 1009 Later", spent: 200, bank: -200, daysOld: 1, laterSpent: 30 },
    ]);

    await page.goto(ACCOUNTS_PATH);
    await expect(page.getByTestId(`account-tag-${ids["E2E 1009 Pending"]}`)).toHaveText("Matches the bank");
    await expect(page.getByTestId(`account-tag-${ids["E2E 1009 Later"]}`)).toHaveText("Matched the bank 1 day ago");
  });

  test("a stale balance says its age instead of reading as a fresh confirmation", async ({ page, workerDbPath }) => {
    const ids = seed(workerDbPath, [{ name: "E2E 748 Stale", spent: 200, bank: -200, daysOld: 3 }]);

    await page.goto(CONNECTIONS_PATH);
    const check = page.getByTestId(`balance-check-${ids["E2E 748 Stale"]}`);
    await expect(check).toContainText("Bank balance as of 3 days ago");
    await expect(check).not.toContainText("Matches your bank");
  });

  test("a starting balance taken from the bank is named on the first check", async ({ page, workerDbPath }) => {
    const ids = seed(workerDbPath, [{ name: "E2E 748 Start", spent: 200, bank: 600, opening: 800 }]);

    await page.goto(ACCOUNTS_PATH);
    await expect(page.getByTestId(`account-tag-${ids["E2E 748 Start"]}`)).toHaveText("Starting balance from the bank");
  });

  test("an account the bank sent no balance for shows no check", async ({ page, workerDbPath }) => {
    seed(workerDbPath, [{ name: "E2E 748 Has", spent: 1, bank: -1 }]);
    const db = new Database(workerDbPath);
    try {
      db.prepare("INSERT INTO accounts (name, account_type) VALUES ('E2E 748 None', 'cash')").run();
    } finally {
      db.close();
    }

    await page.goto(ACCOUNTS_PATH);
    await expect(page.locator('[data-testid^="account-tag-"]')).toHaveCount(1);
    await expect(page.getByTestId("account-row").filter({ hasText: "E2E 748 None" })).not.toContainText("bank");
  });
});
