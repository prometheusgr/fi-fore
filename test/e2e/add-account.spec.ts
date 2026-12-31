import Database from "better-sqlite3";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");

// #1294: Import and Accounts each offer Add account, SimpleFIN first, manual add as the fallback.
// Nothing here reaches SimpleFIN: the failed connect is the real route's refusal, before any claim.

// "Connected" only checks the secret row exists, so the server renders its real connected choices.
function seedSimpleFinConnection(dbPath: string): void {
  const db = new Database(dbPath);
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
  } finally {
    db.close();
  }
}

async function openAddAccount(page: Page): Promise<void> {
  const toggle = page.getByRole("button", { name: "Add account" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("add-account-panel")).toBeVisible();
}

async function createInDialog(page: Page, name: string): Promise<void> {
  const dialog = page.locator("#accountModal");
  await expect(dialog).toHaveClass(/active/);
  await expect(page.locator("#accountName")).toBeFocused();
  await page.locator("#accountName").fill(name);
  await page.locator("#accountTypeCash").check();
  await page.locator("#saveButton").click();
}

test.describe("Add account from Accounts (#1294)", () => {
  test("offers SimpleFIN first, and its choice opens the SimpleFIN connect flow", async ({ page }) => {
    await page.goto("/api/accounts");
    await openAddAccount(page);

    const choices = page.getByTestId("add-account-panel").locator("a, button");
    await expect(choices).toHaveText(["Connect with SimpleFIN", "Add manually"]);

    await withHtmxSwap(page, () => page.getByRole("link", { name: "Connect with SimpleFIN" }).click());
    await expect(page).toHaveURL(/\/api\/import\?option=sync$/);
    await expect(page.getByTestId("simplefin-token-input")).toBeVisible();
  });

  test("manual path creates an account without SimpleFIN, and refuses a second one spelled differently", async ({ page }) => {
    const name = `Credit Union Checking ${Date.now()}`;
    await page.goto("/api/accounts");

    await openAddAccount(page);
    await page.getByRole("button", { name: "Add manually" }).click();
    await expect(page.getByTestId("add-account-panel")).toBeHidden();
    await withHtmxSwap(page, () => createInDialog(page, name));
    await expect(page.getByTestId("accounts-group-cash")).toContainText(name);

    await openAddAccount(page);
    await page.getByRole("button", { name: "Add manually" }).click();
    await createInDialog(page, ` ${name.toUpperCase()} `);
    await expect(page.locator("#accountModal .alert-error")).toHaveText("An account with this name already exists");
  });

  test("links SimpleFIN's account mapping once a bank is connected", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    await page.goto("/api/accounts");
    await openAddAccount(page);

    await withHtmxSwap(page, () => page.getByRole("link", { name: "Link a SimpleFIN account" }).click());
    await expect(page).toHaveURL(/\/api\/live-connections\?manage=accounts$/);
    await expect(page.getByRole("heading", { name: "SimpleFIN connection", level: 1 })).toBeVisible();
    // The seeded secret can't be decrypted, so the real server says why instead of listing accounts.
    await expect(page.getByTestId("simplefin-error").locator(".alert-error")).toBeVisible();
    await expect(page.getByTestId("simplefin-manage")).toBeVisible();
  });
});

test.describe("Add account from Import (#1294, #2473)", () => {
  test("the manual path opens Accounts with the dialog open, then offers Continue import", async ({ page }) => {
    const name = `Hand Added ${Date.now()}`;
    await page.goto("/api/accounts?from=import&add=manual");
    await expect(page.locator("#accountModal")).toHaveClass(/active/);
    await withHtmxSwap(page, () => createInDialog(page, name));

    await expect(page.getByTestId("accounts-group-cash")).toContainText(name);
    await expect(page.getByTestId("continue-import")).toBeVisible();
    await expect(page.locator("#accountModal")).not.toHaveClass(/active/);
  });

  test("a failed SimpleFIN connect on Import falls back to manual add", async ({ page }) => {
    const name = `Not On SimpleFIN ${Date.now()}`;
    await page.goto("/api/import");
    await withHtmxSwap(page, () => page.getByTestId("import-way-simplefin").getByRole("link", { name: "Connect SimpleFIN" }).click());

    await expect(page.getByTestId("simplefin-manual-add")).toBeVisible();
    await page.getByTestId("simplefin-token-input").fill("not a token!");
    await withHtmxSwap(page, () => page.getByTestId("simplefin-connect").click());

    const error = page.getByTestId("simplefin-error").locator(".alert-error");
    await expect(error).toBeVisible();
    await expect(error).not.toContainText("not a token!");
    await withHtmxSwap(page, () => error.getByRole("link", { name: "add the account manually" }).click());

    await expect(page).toHaveURL(/\/api\/accounts\?from=import&add=manual$/);
    await withHtmxSwap(page, () => createInDialog(page, name));
    await expect(page.getByTestId("accounts-group-cash")).toContainText(name);
  });
});
