import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { csvFile, previewFileFor, seedImportAccount } from "./helpers/import";

// #424: a transaction stored without an account (legacy headerless import) is
// assigned to the account of a later import of the same statement, not re-imported.

function seedAccountlessRow(dbPath: string, description: string): void {
  const db = new Database(dbPath);
  try {
    db.pragma("busy_timeout = 5000");
    db.prepare(
      `INSERT INTO transactions (date, account_id, description, amount, category)
       VALUES ('2025-10-13', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('')) ORDER BY name = '' DESC, id LIMIT 1), ?, -10.99, 'Subscriptions')`,
    ).run(description);
  } finally {
    db.close();
  }
}

function storedAccounts(dbPath: string, description: string): string[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    const rows = db
      .prepare("SELECT (SELECT name FROM accounts WHERE id = transactions.account_id) AS account FROM transactions WHERE description = ? ORDER BY id")
      .all(description) as { account: string | null }[];
    return rows.map((r) => r.account ?? "");
  } finally {
    db.close();
  }
}

test.describe("Import assigns account-less rows (#424)", () => {
  let accountName: string;
  let stamp: string;

  test.beforeEach(async ({ page, workerDbPath }) => {
    accountName = await seedImportAccount(page, "Blank Assign");
    stamp = `${Date.now()}-${Math.random()}`;
    seedAccountlessRow(workerDbPath, `Spotify ${stamp}`);
    await previewFileFor(
      page,
      accountName,
      csvFile(["Date,Description,Category,Amount", `2025-10-13,"Spotify ${stamp}","Subscriptions",-10.99`, `2025-10-14,"Coffee ${stamp}","Restaurants",-4.5`], "visa.csv"),
    );
  });

  test("Rows says the match will be assigned, and importing assigns it", async ({ page, workerDbPath }) => {
    await expect(page.getByTestId("blank-account-notice")).toContainText("1 transaction in this file is already stored without an account");

    await withHtmxSwap(page, () => page.getByTestId("import-btn").click());

    await expect(page.getByTestId("import-result")).toContainText("1 existing transaction without an account was given this file's account instead of added again.");
    expect(storedAccounts(workerDbPath, `Spotify ${stamp}`)).toEqual([accountName]);
  });

  test("Import all as new keeps the account-less row and adds a second one", async ({ page, workerDbPath }) => {
    await withHtmxSwap(page, () => page.getByTestId("import-as-new-btn").click());

    await expect(page.getByTestId("import-result-notice")).toContainText(`2 added to ${accountName}`);
    expect(storedAccounts(workerDbPath, `Spotify ${stamp}`)).toEqual(["", accountName]);
  });
});
