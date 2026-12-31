import type { Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";

// #2299: a household already using fi-fore sees How fi-fore works once, at the first launch after the update.

// A transaction ends first run; the marker goes because the fixture's startup probe opens first run, which older versions never marked.
async function seedExistingHousehold(page: Page, dbPath: string): Promise<void> {
  const account = await page.request.post("/api/accounts", { data: { name: "Everyday", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  const transaction = await page.request.post("/api/transactions", {
    data: { date: "2026-10-05", account: "Everyday", description: "Grocer", amount: -42.5 },
  });
  expect(transaction.ok()).toBe(true);
  const db = new Database(dbPath);
  db.prepare("DELETE FROM user_preferences WHERE preference_key = 'how_it_works_seen'").run();
  db.close();
}

test.describe("How fi-fore works, once for people already using it (#2299)", () => {
  test("opens at launch once, goes Home, and the next launch opens the usual page", async ({ page, workerDbPath }) => {
    await seedExistingHousehold(page, workerDbPath);

    await page.goto("/");
    await expect(page.getByTestId("how-new")).toContainText("New in this version. Your data and settings are as you left them.");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("How fi-fore works, on one page");
    await expect(page.getByRole("link", { name: "Go to Home" })).toHaveCount(2);

    await page.getByRole("link", { name: "Go to Home" }).first().click();
    await expect(page.getByTestId("home-page")).toBeVisible();

    await page.goto("/");
    await expect(page.getByTestId("page-name")).toHaveText("Check-in");
  });

  test("never interrupts a link straight to another page", async ({ page, workerDbPath }) => {
    await seedExistingHousehold(page, workerDbPath);
    await page.goto("/api/accounts");
    await expect(page.getByTestId("page-name")).toHaveText("Accounts");
    await expect(page.getByTestId("how-new")).toHaveCount(0);
  });

  test("the sample opens from it, and leaving returns to the household's own data", async ({ page, workerDbPath }) => {
    await seedExistingHousehold(page, workerDbPath);
    await page.goto("/");
    await page.getByRole("button", { name: "Explore the sample" }).click();
    await expect(page.getByTestId("sample-banner")).toBeVisible();

    await page.getByRole("button", { name: "Start with my own data" }).click();
    await expect(page).toHaveURL(/\/days/);
    await expect(page.getByTestId("sample-banner")).toHaveCount(0);
    expect(await (await page.request.get("/api/transactions")).text()).toContain("Grocer");
  });

  test("a new household that saw the start page doesn't get it again", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("start-page")).toBeVisible();
    await page.getByTestId("first-run-skip").click();
    await expect(page.getByTestId("home-page")).toBeVisible();
    await page.goto("/");
    await expect(page.getByTestId("page-name")).toHaveText("Check-in");
  });

  for (const width of [390, 1280]) {
    test(`fits ${width}px with no sideways scroll`, async ({ page, workerDbPath }) => {
      await seedExistingHousehold(page, workerDbPath);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.getByTestId("how-new")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });
  }
});
