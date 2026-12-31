import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { accountRowAction } from "./helpers/accounts";
import { createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";

// #2686: an account's Create/Edit dialog sets Skip Needs Review and a default category, each on its own.

const MONTH = getCurrentMonth();

async function createAccount(page: Page, name: string, account_type = "cash"): Promise<number> {
  const created = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(created.ok()).toBeTruthy();
  return (await created.json()).data.accountId;
}

async function openEdit(page: Page, name: string) {
  await page.goto("/api/accounts");
  await expect(page.locator('[data-controller="accounts"]')).toHaveAttribute("data-bound", "true");
  await accountRowAction(page, name, "Edit");
  const dialog = page.getByTestId("account-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function save(page: Page, id: number) {
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`) && r.request().method() === "PUT"),
    page.getByTestId("account-dialog").getByRole("button", { name: "Save" }).click(),
  ]);
  await expect(page.getByTestId("account-dialog")).toBeHidden();
}

const reviewRow = (page: Page, text: string) => page.locator('#needs-review-section [data-testid="txn-row"]').filter({ hasText: text });

test.describe("Account import settings (#2686)", () => {
  test("Edit saves Skip Needs Review and a default category, and fills them back in", async ({ page }) => {
    const stamp = Date.now();
    const name = `Record ${stamp}`;
    const category = `Retirement ${stamp}`;
    await createCategory(page, category);
    const id = await createAccount(page, name);

    let dialog = await openEdit(page, name);
    const skip = dialog.getByLabel("Skip Needs Review");
    const defaultCategory = dialog.getByLabel("Default category");
    await expect(skip).not.toBeChecked();
    await expect(defaultCategory).toHaveValue("");

    await skip.check();
    await defaultCategory.selectOption({ label: category });
    await save(page, id);

    dialog = await openEdit(page, name);
    await expect(dialog.getByLabel("Skip Needs Review")).toBeChecked();
    await expect(dialog.getByLabel("Default category").locator("option:checked")).toHaveText(category);

    await dialog.getByLabel("Skip Needs Review").uncheck();
    await save(page, id);
    dialog = await openEdit(page, name);
    await expect(dialog.getByLabel("Skip Needs Review")).not.toBeChecked();
    await expect(dialog.getByLabel("Default category").locator("option:checked")).toHaveText(category);
  });

  test("Create after Edit starts with neither setting", async ({ page }) => {
    const name = `Filled ${Date.now()}`;
    const id = await createAccount(page, name);
    await openEdit(page, name);
    await page.getByTestId("account-dialog").getByLabel("Skip Needs Review").check();
    await save(page, id);

    await page.getByRole("button", { name: "Add account" }).click();
    await page.getByRole("button", { name: "Add manually" }).click();
    const dialog = page.getByTestId("account-dialog");
    await expect(dialog.getByLabel("Skip Needs Review")).not.toBeChecked();
    await expect(dialog.getByLabel("Default category")).toHaveValue("");
  });

  test("a Skip Needs Review account's transaction leaves Needs Review, and comes back when it's turned off", async ({ page }) => {
    const stamp = Date.now();
    const name = `Skip ${stamp}`;
    const description = `DEFERRAL ${stamp}`;
    const id = await createAccount(page, name);
    await createTransaction(page, { date: `${MONTH}-01`, account: name, description, amount: -25 });

    await page.goto(`/days?month=${MONTH}&tab=review`);
    await expect(reviewRow(page, description)).toBeVisible();

    await openEdit(page, name);
    await page.getByTestId("account-dialog").getByLabel("Skip Needs Review").check();
    await save(page, id);
    await page.goto(`/days?month=${MONTH}&tab=review`);
    await page.waitForLoadState("networkidle");
    await expect(reviewRow(page, description)).toBeHidden();

    const reviewed = page.getByTestId("reviewed-items");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/needs-review/${MONTH}/reviewed`)),
      reviewed.locator("summary").click(),
    ]);
    const skipped = reviewed.getByTestId("txn-row").filter({ hasText: description });
    await expect(skipped.getByTestId("txn-row-reviewed-how")).toHaveText("Its account skips Needs Review");
    await expect(skipped.getByRole("button", { name: "Return to Needs Review" })).toHaveCount(0);

    await openEdit(page, name);
    await page.getByTestId("account-dialog").getByLabel("Skip Needs Review").uncheck();
    await save(page, id);
    await page.goto(`/days?month=${MONTH}&tab=review`);
    await expect(reviewRow(page, description)).toBeVisible();
  });
});
