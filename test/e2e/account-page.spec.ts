import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { getPreviousMonth } from "./helpers/test-data";
import { accountRow, accountRowAction } from "./helpers/accounts";

// #2470: every account has its own page, opened from its row: a reading, four facts, statements and the latest three.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function createAccount(page: Page, name: string, account_type = "cash"): Promise<number> {
  const response = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data.accountId;
}

async function addTransaction(page: Page, account: string, day: string, amount: number, description: string) {
  const response = await page.request.post("/api/transactions", { data: { date: `${getPreviousMonth()}-${day}`, account, description, amount } });
  expect(response.ok()).toBeTruthy();
}

async function addStatement(page: Page, accountId: number, date: string, balance: number, notes = "") {
  const response = await page.request.post("/api/statement-balances", { data: { account_id: accountId, statement_date: date, balance, notes } });
  expect(response.ok()).toBeTruthy();
}

async function seedChecking(page: Page): Promise<number> {
  const id = await createAccount(page, "Everyday Checking");
  for (const [day, amount, description] of [["01", 3000, "PAYROLL"], ["02", -40, "GROCER"], ["03", -25, "FUEL"], ["04", -9, "CAFE"]] as const) {
    await addTransaction(page, "Everyday Checking", day, amount, description);
  }
  return id;
}

async function openPage(page: Page, id: number) {
  await page.goto(`/api/accounts/${id}`);
  await expect(page.getByTestId("account-page")).toHaveAttribute("data-bound", "true");
}

test.describe("Account page (#2470)", () => {
  test.use({ viewport: DESKTOP });

  test("the row's name opens the page: reading, four facts and the history range", async ({ page }) => {
    const id = await seedChecking(page);
    await page.goto("/api/accounts");

    await Promise.all([page.waitForURL(`**/api/accounts/${id}`), accountRow(page, "Everyday Checking").getByRole("link", { name: "Everyday Checking" }).click()]);

    await expect(page.getByRole("heading", { level: 1, name: "Everyday Checking" })).toBeVisible();
    await expect(page.getByTestId("account-reading")).toHaveText(
      "Everyday Checking holds $2,926.00. No bank balance or statement backs it yet; add a statement to check it.",
    );
    await expect(page.getByTestId("account-fact-today")).toContainText("from 4 transactions");
    await expect(page.getByTestId("account-fact-statement")).toContainText("None yet");
    await expect(page.getByTestId("account-history")).toContainText(" → ");
  });

  test("Add a statement opens a dialog, says the date in words and lists the statement", async ({ page }) => {
    const id = await seedChecking(page);
    await openPage(page, id);

    const add = page.getByRole("button", { name: "Add a statement" });
    await add.click();
    const dialog = page.getByTestId("statement-dialog");
    await expect(dialog).toHaveClass(/active/);
    await expect(page.locator("#statementDate")).toBeFocused();

    await page.locator("#statementDate").fill(`${getPreviousMonth()}-03`);
    await expect(page.getByTestId("statement-date-words")).not.toBeEmpty();
    await page.locator("#statementBalance").fill("2935");
    await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`)), page.getByTestId("statement-submit").click()]);

    await expect(dialog).not.toHaveClass(/active/);
    const statement = page.getByTestId("account-statement");
    await expect(statement).toHaveCount(1);
    await expect(statement).toContainText("$2,935.00");
    await expect(statement).not.toContainText(`${getPreviousMonth()}-03`);
    await expect(page.getByTestId("account-reading")).toContainText("That matches the");
  });

  test("Escape closes Add a statement and focus returns to the button", async ({ page }) => {
    const id = await seedChecking(page);
    await openPage(page, id);

    const add = page.getByRole("button", { name: "Add a statement" });
    await add.click();
    await expect(page.getByTestId("statement-dialog")).toHaveClass(/active/);
    await page.keyboard.press("Escape");

    await expect(page.getByTestId("statement-dialog")).not.toHaveClass(/active/);
    await expect(add).toBeFocused();
  });

  test("Delete removes a statement at once and Undo brings it back", async ({ page }) => {
    const id = await createAccount(page, `Statements ${Date.now()}`);
    await addStatement(page, id, "2026-10-31", 123.45, "October");
    await openPage(page, id);

    const statement = page.getByTestId("account-statement");
    await expect(statement).toContainText("October");
    await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`)), statement.getByRole("button", { name: /^Delete the Oct 31/ }).click()]);

    await expect(statement).toHaveCount(0);
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Statement deleted");
    await notice.getByRole("button", { name: "Undo" }).click();

    await expect(statement).toContainText("October");
    await expect(statement).toContainText("$123.45");
  });

  test("a double click on a statement's Delete deletes it once, with no error", async ({ page }) => {
    const id = await createAccount(page, `Double ${Date.now()}`);
    await addStatement(page, id, "2026-10-31", 50);
    await openPage(page, id);
    const deletes: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "DELETE") deletes.push(r.url());
    });

    await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`)), page.getByTestId("statement-delete").dblclick()]);

    await expect(page.getByTestId("undo-notice")).toContainText("Statement deleted");
    await expect(page.getByTestId("accounts-error")).toHaveCount(0);
    expect(deletes).toHaveLength(1);
  });

  test("shows the latest three on the shared row and links all of them in Transactions", async ({ page }) => {
    const id = await seedChecking(page);
    await openPage(page, id);

    const latest = page.getByTestId("account-latest");
    await expect(latest.getByTestId("txn-row")).toHaveCount(3);
    await expect(latest.getByTestId("txn-row").first()).toContainText("CAFE");
    await expect(latest).not.toContainText("PAYROLL");

    await Promise.all([page.waitForURL(`**/api/transactions?accountId=${id}`), latest.getByRole("link", { name: "All 4 in Transactions ›" }).click()]);
    await expect(page.getByTestId("txn-row")).toHaveCount(4);
  });

  test("the list's Statements and a statement gap's Check land on the page's statements", async ({ page }) => {
    const id = await seedChecking(page);
    await addStatement(page, id, `${getPreviousMonth()}-01`, 2900);
    await addStatement(page, id, `${getPreviousMonth()}-04`, 1000);
    await page.goto("/api/accounts");

    await Promise.all([page.waitForURL(`**/api/accounts/${id}#account-statements`), page.getByTestId(`account-check-${id}`).click()]);
    await expect(page.locator("#account-statements")).toBeInViewport();

    await page.goto("/api/accounts");
    await Promise.all([page.waitForURL(`**/api/accounts/${id}#account-statements`), accountRowAction(page, "Everyday Checking", "Statements")]);
    await expect(page.getByTestId("account-statement")).toHaveCount(2);
  });

  test("Edit renames the account in place, and Close then Reopen keep the page", async ({ page }) => {
    const id = await seedChecking(page);
    await openPage(page, id);

    await page.getByRole("button", { name: "Other actions for Everyday Checking" }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    await page.locator("#accountName").fill("Main Checking");
    await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`) && r.request().method() === "GET"), page.locator("#saveButton").click()]);
    await expect(page.getByRole("heading", { level: 1, name: "Main Checking" })).toBeVisible();

    await page.getByRole("button", { name: "Other actions for Main Checking" }).click();
    await page.getByRole("menuitem", { name: "Close", exact: true }).click();
    await page.getByTestId("close-account-submit").click();
    await expect(page.getByTestId("close-account-submit")).toHaveText("Close anyway");
    await page.getByTestId("close-account-submit").click();
    await expect(page.getByTestId("account-reading")).toContainText("so it's not in today's cash or net worth");

    await page.getByTestId(`account-reopen-${id}`).click();
    await expect(page.getByTestId("account-reading")).toContainText("Main Checking holds");
  });

  test("Delete on an account with no transactions goes back to Accounts", async ({ page }) => {
    const id = await createAccount(page, "Spare Savings");
    await openPage(page, id);

    await page.getByRole("button", { name: "Other actions for Spare Savings" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await Promise.all([page.waitForURL("**/api/accounts"), page.getByTestId("delete-account-submit").click()]);

    await expect(page.getByTestId("accounts-page")).toBeVisible();
    await expect(page.getByText("Spare Savings deleted.")).toBeVisible();
  });

  test("an unknown account is a 404 page", async ({ page }) => {
    const response = await page.goto("/api/accounts/999999");
    expect(response?.status()).toBe(404);
    await expect(page.getByText("Account not found")).toBeVisible();
  });
});

test.describe("Account page on a phone (#2470)", () => {
  test.use({ viewport: PHONE });

  test("fits 390 px without sideways scroll, its buttons 44 px tall", async ({ page }) => {
    const id = await seedChecking(page);
    await addStatement(page, id, `${getPreviousMonth()}-01`, 2900, "A long note that has to wrap on a phone");
    await openPage(page, id);

    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(PHONE.width);
    for (const button of [page.getByRole("button", { name: "Add a statement" }), page.getByTestId("statement-delete")]) {
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByTestId("account-latest").getByTestId("txn-row")).toHaveCount(3);
  });
});
