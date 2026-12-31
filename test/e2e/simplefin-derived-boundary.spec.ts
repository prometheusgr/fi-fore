import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateSimpleFinMapping } = require("../../dist/views/LiveConnectionsView");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");

const PAGE_PATH = "/api/live-connections";
const ACCOUNTS_PATH = "/api/live-connections/simplefin/accounts";
// Ids date from #2173, so nothing another spec seeded can match them.
const EXTERNAL_ID = "E2E-2173-CHK";
const ACCOUNT_NAME = "E2E 2173 Checking";
const CSV_ROWS = [
  ["2026-09-28", "RENT", -900],
  ["2026-10-01", "COFFEE", -4.5],
  ["2026-10-05", "GROCERIES", -61.2],
] as const;

// An account the household filled from a CSV, and a token row that marks SimpleFIN connected but can't be read.
function seedCsvHistory(dbPath: string): number {
  const db = new Database(dbPath);
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
    const accountId = Number(db.prepare("INSERT INTO accounts (name, account_type) VALUES (?, 'cash')").run(ACCOUNT_NAME).lastInsertRowid);
    const insert = db.prepare("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, ?, ?, 'Uncategorized')");
    for (const [date, description, amount] of CSV_ROWS) insert.run(date, accountId, description, amount);
    return accountId;
  } finally {
    db.close();
  }
}

function storedFor(dbPath: string, accountId: number): { rows: number; linked: string | null; columns: string[] } {
  const db = new Database(dbPath, { readonly: true });
  try {
    const rows = (db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE account_id = ?").get(accountId) as { n: number }).n;
    const link = db.prepare("SELECT external_account_id FROM bank_live_connections WHERE account_id = ?").get(accountId) as
      | { external_account_id: string }
      | undefined;
    const columns = (db.prepare("PRAGMA table_info(bank_live_connections)").all() as { name: string }[]).map((c) => c.name);
    return { rows, linked: link?.external_account_id ?? null, columns };
  } finally {
    db.close();
  }
}

test.describe("Connect bank works out where bank history starts (#2173)", () => {
  test("links an account with imported CSV rows in one click: no date asked, no row doubled", async ({ page, workerDbPath }) => {
    const accountId = seedCsvHistory(workerDbPath);
    // Real SimpleFIN is off limits, so Manage accounts answers with the mapping the service builds for a name match.
    const mapping = generateSimpleFinMapping({
      notices: [],
      rows: [{ id: EXTERNAL_ID, name: ACCOUNT_NAME, institution: "First Bank", balance: 512.34, selectedAccountId: accountId, suggested: true, guessedType: "cash" }],
      options: [{ id: accountId, name: ACCOUNT_NAME }],
    });
    await page.route((url) => url.pathname === ACCOUNTS_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body: mapping }));
    await page.goto(PAGE_PATH);
    await withHtmxSwap(page, () => page.getByTestId("simplefin-manage").click());

    const form = page.getByTestId("simplefin-mapping");
    await expect(page.getByTestId(`simplefin-map-select-${EXTERNAL_ID}`)).toHaveValue(String(accountId));
    await expect(form.locator('input[type="date"]')).toHaveCount(0);
    await expect(form).not.toContainText(/cutover/i);
    await expect(form).toContainText("Each sync brings in what your bank has that fi-fore doesn't already hold.");

    // The real link route saves the link and runs the sync, which can only reach SimpleFIN's refusal here.
    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());
    await expect(page.getByTestId(`live-connection-row-${accountId}`)).toBeVisible();

    expect(storedFor(workerDbPath, accountId)).toEqual({
      rows: CSV_ROWS.length,
      linked: EXTERNAL_ID,
      columns: expect.not.arrayContaining(["cutover_date"]),
    });
  });
});
