import { test, expect } from "./fixtures";

// #1583: deleting a statement balance and seeding accounts act at once and offer Undo, never confirm().

test.describe("Accounts page undo (#1583)", () => {
  const dialogs: string[] = [];

  test.beforeEach(async ({ page }) => {
    dialogs.length = 0;
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
  });

  test("Delete on a statement balance removes it at once and Undo restores it", async ({ page }) => {
    const name = `Statements ${Date.now()}`;
    const created = await page.request.post("/api/accounts", { data: { name, account_type: "cash" } });
    const accountId = (await created.json()).data.accountId;
    await page.request.post("/api/statement-balances", {
      data: { account_id: accountId, statement_date: "2026-10-31", balance: 123.45, notes: "October" },
    });

    await page.goto(`/api/accounts/${accountId}`);
    const list = page.locator("#account-statements");
    await expect(list).toContainText("Oct 31");
    await list.getByRole("button", { name: /^Delete the Oct 31/ }).click();

    await expect(list).toContainText("No statements yet.");
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Statement deleted");
    await notice.getByRole("button", { name: "Undo" }).click();

    await expect(list).toContainText("Oct 31");
    await expect(list).toContainText("October");
    expect(dialogs).toEqual([]);
  });
});
