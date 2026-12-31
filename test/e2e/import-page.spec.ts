import path from "node:path";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { answerAccount, chooseImportFile, csvFile, seedImportAccount, swapStep } from "./helpers/import";

const MULTI_ACCOUNT_FIXTURE = path.join(process.cwd(), "test", "fixtures", "sample-multi-account-export.csv");

test.describe("Import page", () => {
  test("navigating away after a direct load does not nest the app shell (#276)", async ({ page }) => {
    await seedImportAccount(page);
    await page.goto("/api/import");
    await expect(page.getByTestId("import-step-file")).toBeVisible();
    await page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click();
    await expect(page).toHaveURL(/\/api\/transactions/);

    await expect(page.locator(".nav-bar")).toHaveCount(1);
  });

  test("changing a column's role updates its money alignment on Columns (#308)", async ({ page }) => {
    const accountName = await seedImportAccount(page);
    await page.goto("/api/import");
    await chooseImportFile(page, csvFile(["Date,Description,Amount", "03/04/2025,Cafe 308,-4.50"]));
    await answerAccount(page, accountName);
    await expect(page.locator(".mapping-table")).toBeVisible();

    const columnIsMoney = async (index: number, money: boolean) => {
      const cell = page.locator(`.mapping-table tbody tr td:nth-child(${index + 1})`).first();
      const header = page.locator(`.mapping-table thead th:nth-child(${index + 1})`);
      for (const el of [cell, header]) {
        if (money) await expect(el).toHaveClass(/\bamount\b/);
        else await expect(el).not.toHaveClass(/\bamount\b/);
      }
    };

    await columnIsMoney(0, false);
    await columnIsMoney(2, true);
    await page.getByTestId("role-select-0").selectOption("balance");
    await columnIsMoney(0, true);
    await page.getByTestId("role-select-2").selectOption("skip");
    await columnIsMoney(2, false);
  });

  test("a multi-account file asks which account each value is, then routes its rows (#271)", async ({ page }) => {
    await seedImportAccount(page);
    await page.goto("/api/import");
    await chooseImportFile(page, MULTI_ACCOUNT_FIXTURE);

    const matchForm = page.getByTestId("account-match-form");
    await expect(matchForm).toBeVisible();
    await expect(page.getByTestId("import-btn")).toHaveCount(0);
    for (const select of await matchForm.locator("select").all()) {
      await select.selectOption("new:cash");
    }
    await swapStep(page, () => page.getByTestId("account-match-next").click());

    await expect(page.getByTestId("import-check-heading")).toContainText("across");
    await expect(page.getByTestId("import-rows-new")).toContainText("Dining Rewards Card - Ending in 3333");
    const descriptions = await page.locator("[data-row-status] .txn-row-desc-text").allTextContents();
    expect(descriptions.length).toBeGreaterThan(0);
    expect(descriptions.filter((d) => d.includes("Ending in"))).toEqual([]);
  });

  test("at 390 px neither step 1 nor the account matches scroll sideways (#2455)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedImportAccount(page);
    await page.goto("/api/import");
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);

    await withHtmxSwap(page, () => page.getByTestId("csv-file-input").setInputFiles(MULTI_ACCOUNT_FIXTURE));
    await expect(page.getByTestId("account-match-form")).toBeVisible();
    await expect(page.getByTestId("import-steps-short")).toHaveText("2 of 4 · Accounts");
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});
