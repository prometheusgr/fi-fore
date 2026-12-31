import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { accountRow as rowNamed } from "./helpers/accounts";
import { createCategory, deleteForecast } from "./helpers/test-data";

// AccountsController (#2469): binds once, survives the list's htmx swaps, and never uses an inline handler.

async function createAccount(page: Page, name: string, account_type = "cash"): Promise<number> {
  const created = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(created.ok()).toBeTruthy();
  return (await created.json()).data.accountId;
}


async function swapList(page: Page, show: string) {
  await Promise.all([
    page.waitForResponse((r) => r.url().includes(`show=${show}`)),
    page.getByTestId(`accounts-show-${show}`).click(),
  ]);
  await expect(page.getByTestId(`accounts-show-${show}`)).toHaveAttribute("aria-pressed", "true");
}

test.describe("Accounts - Controller Lifecycle (HTMX Swap Stability)", () => {
  test("Add manually opens the Create Account dialog on first load", async ({ page }) => {
    await page.goto("/api/accounts");
    await page.getByRole("button", { name: "Add account" }).click();
    await page.getByRole("button", { name: "Add manually" }).click();

    await expect(page.locator("#accountModal")).toHaveClass(/active/);
    await expect(page.locator("#modalTitle")).toHaveText("Create Account");
  });

  test("row actions still answer once after the list swaps, and Escape closes the dialog", async ({ page }) => {
    await createAccount(page, "Swap Checking");
    await page.goto("/api/accounts");
    await expect(page.locator('[data-controller="accounts"]')).toHaveAttribute("data-bound", "true");

    await swapList(page, "cash");
    await swapList(page, "all");

    const row = rowNamed(page, "Swap Checking");
    await row.getByRole("button", { name: "Other actions for Swap Checking" }).click();
    await row.getByRole("menuitem", { name: "Edit", exact: true }).click();
    await expect(page.locator("#accountModal")).toHaveClass(/active/);

    await page.keyboard.press("Escape");
    await expect(page.locator("#accountModal")).not.toHaveClass(/active/);
  });

  test("an account's page binds once and a statement saves once, also after the page swaps (#2470)", async ({ page }) => {
    const id = await createAccount(page, "Page Checking");
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/statement-balances")) posts.push(r.url());
    });
    await page.goto(`/api/accounts/${id}`);
    await expect(page.getByTestId("account-page")).toHaveAttribute("data-bound", "true");

    for (const [date, count] of [["2026-10-31", 1], ["2026-11-30", 2]] as const) {
      await page.getByTestId("statement-add").click();
      await page.locator("#statementDate").fill(date);
      await page.locator("#statementBalance").fill("10");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`)), page.getByTestId("statement-submit").click()]);
      await expect(page.getByTestId("account-statement")).toHaveCount(count);
      expect(posts).toHaveLength(count);
    }
    await expect(page.getByTestId("account-page")).toHaveAttribute("data-bound", "true");
    await expect(page.locator("[onclick], [onchange], [onsubmit], [oninput]")).toHaveCount(0);
  });

  test("a card's Plan this payment saves once, also after the page reloads behind it (#2471)", async ({ page }) => {
    const id = await createAccount(page, "Lifecycle Card", "credit");
    const category = `E2E-Lifecycle-${Date.now()}`;
    await createCategory(page, category);
    const saved: number[] = [];
    page.on("response", async (r) => {
      if (r.request().method() === "POST" && r.url().endsWith("/api/forecast/items")) saved.push((await r.json()).data.item.id);
    });
    await page.goto(`/api/accounts/${id}`);
    const modal = page.getByTestId("forecast-modal");

    for (const count of [1, 2]) {
      await page.getByRole("button", { name: "Plan this payment" }).click();
      await modal.getByLabel("Category *").selectOption(category);
      await modal.getByLabel("Amount *").fill("-25");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/accounts/${id}`)), modal.getByRole("button", { name: "Save" }).click()]);
      await expect(page.getByTestId("accounts-message")).toBeVisible();
      await expect.poll(() => saved.length).toBe(count);
    }
    await expect(page.getByTestId("account-page")).toHaveAttribute("data-bound", "true");
    await expect(page.locator("[onclick], [onchange], [onsubmit], [oninput]")).toHaveCount(0);
    for (const item of saved) await deleteForecast(page, item);
  });

  test("an account named with an apostrophe stays intact through edit (#649)", async ({ page }) => {
    const name = `Trader Joe's "produce" <b>`;
    await createAccount(page, name);
    await page.goto("/api/accounts");

    const row = rowNamed(page, name);
    await row.getByRole("button", { name: `Other actions for ${name}` }).click();
    await row.getByRole("menuitem", { name: "Edit" }).click();

    await expect(page.locator("#accountModal")).toHaveClass(/active/);
    await expect(page.locator("#accountName")).toHaveValue(name);
  });

  test("Delete removes an account in any group, not only the first (#1507)", async ({ page }) => {
    const stamp = Date.now();
    const cash = `Delete cash ${stamp}`;
    const investment = `Delete invest ${stamp}`;
    await createAccount(page, cash);
    await createAccount(page, investment, "investment");
    await page.goto("/api/accounts");

    const row = rowNamed(page, investment);
    await row.getByRole("button", { name: `Other actions for ${investment}` }).click();
    await row.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByTestId("delete-account-submit").click();

    await expect(row).toHaveCount(0);
    await expect(rowNamed(page, cash)).toBeVisible();
  });

  test("Delete refused by the server shows the server's reason in the dialog (#1507)", async ({ page }) => {
    const name = `Delete busy ${Date.now()}`;
    await createAccount(page, name, "investment");
    await page.goto("/api/accounts");
    const txn = await page.request.post("/api/transactions", {
      data: { date: "2026-01-05", account: name, description: "busy", amount: -5 },
    });
    expect(txn.ok()).toBeTruthy();

    const row = rowNamed(page, name);
    await row.getByRole("button", { name: `Other actions for ${name}` }).click();
    await row.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByTestId("delete-account-submit").click();

    await expect(page.getByTestId("account-modal-error")).toContainText("existing transactions");
    await expect(row).toBeVisible();
  });

  test("the page has no inline event handlers", async ({ page }) => {
    await createAccount(page, "Inline Check");
    await page.goto("/api/accounts");
    await expect(page.locator("[onclick], [onchange], [onsubmit], [oninput]")).toHaveCount(0);
  });
});
