import { test, expect } from "./fixtures";

// #1518: a refused save, statement or seed shows the server's reason in an .alert-error, never alert().

test.describe("Accounts page messages (#1518)", () => {
  test.beforeEach(async ({ page }) => {
    page.on("dialog", (dialog) => {
      if (dialog.type() === "alert") throw new Error(`alert() shown: ${dialog.message()}`);
      return dialog.accept();
    });
  });

  test("a refused save shows the server's reason in the dialog", async ({ page }) => {
    const name = `Dup ${Date.now()}`;
    expect((await page.request.post("/api/accounts", { data: { name, account_type: "cash" } })).ok()).toBeTruthy();

    await page.goto("/api/accounts");
    await page.getByRole("button", { name: "Add account" }).click();
    await page.getByRole("button", { name: "Add manually" }).click();
    await page.locator("#accountName").fill(name);
    await page.locator("#accountTypeCash").check();
    await page.locator("#saveButton").click();

    const message = page.locator("#accountModal .alert-error");
    await expect(message).toHaveText("An account with this name already exists");
    await expect(page.locator("#accountModal")).toHaveClass(/active/);
  });

  test("a refused statement delete shows the server's reason on the account's page", async ({ page }) => {
    const name = `Statements ${Date.now()}`;
    const created = await page.request.post("/api/accounts", { data: { name, account_type: "cash" } });
    const accountId = (await created.json()).data.accountId;
    const added = await page.request.post("/api/statement-balances", {
      data: { account_id: accountId, statement_date: "2026-10-31", balance: 100 },
    });
    const statementId = (await added.json()).data?.id ?? (await added.json()).statementBalance?.id;

    await page.goto(`/api/accounts/${accountId}`);
    const deleteBtn = page.getByTestId("statement-delete").first();
    await expect(deleteBtn).toBeVisible();
    await page.request.delete(`/api/statement-balances/${statementId ?? (await page.getByTestId("account-statement").first().getAttribute("data-statement-id"))}`);
    await deleteBtn.click();

    await expect(page.getByTestId("accounts-error")).toHaveText("Couldn't delete the statement: Statement balance not found");
  });

  test("a refused seed shows the server's reason on the page", async ({ page }) => {
    const name = `Seed ${Date.now()}`;
    expect((await page.request.post("/api/accounts", { data: { name, account_type: "cash" } })).ok()).toBeTruthy();

    await page.goto("/api/accounts");
    await page.getByRole("button", { name: "More account actions" }).click();
    await page.getByRole("menuitem", { name: "Seed from Transactions" }).click();

    await expect(page.getByTestId("accounts-error")).toHaveText("Accounts already exist. Seeding not needed.");
  });
});
