import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseImportFile, csvFile } from "./helpers/import";

test.describe("First-run import: Accounts → Continue import (#275)", () => {
  test("creating an account after arriving from Import offers Continue import", async ({
    page,
  }) => {
    await page.goto("/api/accounts?from=import");

    await page.getByRole("button", { name: "Add account" }).click();
    await page.getByRole("button", { name: "Add manually" }).click();
    const accountName = `Continue Import ${Date.now()}`;
    await page.locator("#accountName").fill(accountName);
    await page.locator("#accountTypeCash").check();
    await page.locator("#saveButton").click();

    const continueImport = page.locator('[data-testid="continue-import"]');
    await expect(continueImport).toBeVisible();
    await withHtmxSwap(page, () => continueImport.click());

    await expect(page).toHaveURL(/\/api\/import/);
    // Continue import lands on step 1; the new account is offered once a file is chosen (#2473).
    await expect(page.getByTestId("import-step-file")).toBeVisible();
    await chooseImportFile(page, csvFile(["Date,Description,Amount", "03/04/2025,First 2473,-1.00"], "first.csv"));
    await expect(
      page.locator('[data-testid="account-select"] option', { hasText: accountName }),
    ).toHaveCount(1);
  });
});
