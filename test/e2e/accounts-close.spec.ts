import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { accountMenuButton, accountRow, accountRowAction } from "./helpers/accounts";

// #1888: Accounts closes an account with a date and reopens it; a closed account leaves Current Cash, its history kept (#2469: row ⋯, Closed group).
// Rows are dated two months back so the case holds on any day.

function seedAccounts(dbPath: string): void {
  const db = new Database(dbPath);
  try {
    db.exec("DELETE FROM reconciliation_matches; DELETE FROM transactions; DELETE FROM bank_live_connections; DELETE FROM accounts;");
    const add = db.prepare("INSERT INTO accounts (name, account_type) VALUES (?, 'cash')");
    const row = db.prepare(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (date('now', 'localtime', 'start of month', '-2 months'), ?, 'Opening', ?, 'Misc')",
    );
    row.run(add.run("Checking").lastInsertRowid, 1000);
    const oldSavings = add.run("Old Savings").lastInsertRowid;
    row.run(oldSavings, 12);
    row.run(oldSavings, -12);
  } finally {
    db.close();
  }
}

// #2449: the dialog's default day is the household's, not the browser's; the browser here is a day or two ahead of it.
test.describe("Close date follows the household's day (#2449)", () => {
  test.use({ timezoneId: "Pacific/Kiritimati" });

  test.beforeEach(async ({ page, workerDbPath }) => {
    await seedOnboardedHousehold(page);
    seedAccounts(workerDbPath);
    const db = new Database(workerDbPath);
    try {
      db.prepare("INSERT OR REPLACE INTO user_preferences (preference_key, preference_value) VALUES ('household_time_zone', 'Pacific/Pago_Pago')").run();
    } finally {
      db.close();
    }
  });

  test("the default Closed on day is the household's and closes the account", async ({ page }) => {
    const householdDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Pago_Pago" }).format(new Date());
    await page.goto("/api/accounts");
    await accountRowAction(page, "Old Savings", "Close");

    const dialog = page.getByRole("dialog", { name: "Close account" });
    await expect(dialog.getByLabel("Closed on")).toHaveValue(householdDay);
    await expect(dialog.getByLabel("Closed on")).toHaveAttribute("max", householdDay);
    await withHtmxSwap(page, () => dialog.getByRole("button", { name: "Close account" }).click());
    await expect(page.getByTestId("accounts-section-closed")).toContainText("Old Savings");
  });
});

test.describe("Close and reopen an account (#1888)", () => {
  const dialogs: string[] = [];

  test.beforeEach(async ({ page, workerDbPath }) => {
    dialogs.length = 0;
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    await seedOnboardedHousehold(page);
    seedAccounts(workerDbPath);
  });

  test("Close asks for the day, folds the account into Closed, and Undo reopens it", async ({ page }) => {
    await page.goto("/api/accounts");
    await accountRowAction(page, "Old Savings", "Close");

    const dialog = page.getByRole("dialog", { name: "Close account" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("close-account-name")).toHaveText("Old Savings");
    await expect(dialog.getByLabel("Closed on")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await withHtmxSwap(page, () => dialog.getByRole("button", { name: "Close account" }).click());

    const closed = page.getByTestId("accounts-section-closed");
    await expect(closed).toContainText("Old Savings");
    await expect(closed).toContainText("$0.00");
    await expect(page.getByTestId("accounts-group-cash")).not.toContainText("Old Savings");
    await expect(page.getByTestId("accounts-group-cash").locator(".accounts-group-total")).toHaveText("$1,000");

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Old Savings closed.");
    await withHtmxSwap(page, () => notice.getByRole("button", { name: "Undo" }).click());
    await expect(page.getByTestId("accounts-group-cash")).toContainText("Old Savings");
    await expect(page.getByTestId("accounts-section-closed")).toHaveCount(0);
    expect(dialogs).toEqual([]);
  });

  test("Closing an account that still holds money names the balance and closes only on Close anyway (#2090)", async ({ page, workerDbPath }) => {
    const db = new Database(workerDbPath);
    try {
      const id = db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Leftover', 'cash')").run().lastInsertRowid;
      db.prepare(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (date('now', 'localtime', 'start of month', '-2 months'), ?, 'Opening', 2300, 'Misc')",
      ).run(id);
    } finally {
      db.close();
    }
    await page.goto("/api/accounts");
    await accountRowAction(page, "Leftover", "Close");
    const dialog = page.getByRole("dialog", { name: "Close account" });
    await dialog.getByRole("button", { name: "Close account" }).click();

    await expect(dialog.getByRole("alert")).toContainText("$2,300.00");
    await expect(page.getByTestId("accounts-section-closed")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Close account" })).toHaveCount(0);

    await withHtmxSwap(page, () => dialog.getByRole("button", { name: "Close anyway" }).click());
    await expect(page.getByTestId("accounts-section-closed")).toContainText("Leftover");
  });

  test("Cancel after the balance warning, then Close again, warns again (#2090)", async ({ page, workerDbPath }) => {
    const db = new Database(workerDbPath);
    try {
      const id = db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Leftover', 'cash')").run().lastInsertRowid;
      db.prepare(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (date('now', 'localtime', 'start of month', '-2 months'), ?, 'Opening', 40, 'Misc')",
      ).run(id);
    } finally {
      db.close();
    }
    await page.goto("/api/accounts");
    const dialog = page.getByRole("dialog", { name: "Close account" });
    await accountRowAction(page, "Leftover", "Close");
    await dialog.getByRole("button", { name: "Close account" }).click();
    await expect(dialog.getByRole("button", { name: "Close anyway" })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await accountRowAction(page, "Leftover", "Close");
    await expect(dialog.getByRole("button", { name: "Close account" })).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });

  test("Escape and Cancel leave the account open, focus back on its ⋯", async ({ page }) => {
    await page.goto("/api/accounts");
    const dialog = page.getByRole("dialog", { name: "Close account" });

    await accountRowAction(page, "Old Savings", "Close");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(accountMenuButton(page, "Old Savings")).toBeFocused();
    await accountRowAction(page, "Old Savings", "Close");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("accounts-section-closed")).toHaveCount(0);
  });

  test("a closed account leaves Days' Current Cash, and How it adds up names the accounts left", async ({ page }) => {
    await page.goto("/api/accounts");
    await accountRowAction(page, "Old Savings", "Close");
    await withHtmxSwap(page, () => page.getByRole("button", { name: "Close account" }).click());
    await expect(page.getByTestId("accounts-section-closed")).toContainText("Old Savings");

    await page.goto("/days?tab=cash");
    const section = page.getByTestId("cash-status-section");
    await withHtmxSwap(page, () => section.getByTestId("current-cash-open").click());
    const breakdown = page.getByRole("dialog", { name: "How it adds up" });
    await expect(breakdown).toContainText("In your cash accounts");
    await expect(breakdown).toContainText("Checking");
    await expect(breakdown).not.toContainText("Old Savings");
    await expect(breakdown.getByTestId("cash-breakdown-total")).toContainText("$1,000.00");
  });

  test("Reopen on a closed account puts it back", async ({ page }) => {
    await page.goto("/api/accounts");
    const id = await accountRow(page, "Old Savings").getAttribute("data-account-id");
    const closedOn = await page.evaluate(() => (window as unknown as { LocalDate: { toDateString(d: Date): string } }).LocalDate.toDateString(new Date()));
    expect((await page.request.post(`/api/accounts/${id}/close`, { data: { closed_on: closedOn } })).ok()).toBe(true);

    await page.reload();
    await page.getByTestId("accounts-section-closed").locator("summary").click();
    await withHtmxSwap(page, () => page.getByTestId("accounts-section-closed").getByRole("button", { name: "Reopen" }).click());
    await expect(page.getByTestId("accounts-group-cash")).toContainText("Old Savings");
    await expect(page.getByTestId("accounts-message")).toHaveText("Old Savings reopened.");
  });
});
