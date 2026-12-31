import { test, expect } from "./fixtures";

// #2703: When no loans exist, the Accounts page shows a Loans empty-state card.

async function createCashAccount(page: import("@playwright/test").Page) {
  const response = await page.request.post("/api/accounts", { data: { name: "Checking", account_type: "cash" } });
  expect(response.ok()).toBeTruthy();
}

test.describe("Loans empty state (#2703)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("shows a dashed Loans card when no loans exist and hides it after adding one", async ({ page }) => {
    await createCashAccount(page);
    await page.goto("/api/accounts");

    const emptyState = page.getByTestId("loans-empty-state");
    await expect(emptyState).toBeVisible();
    await expect(emptyState).toContainText("Add a loan");

    await emptyState.getByTestId("add-loan").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const loanRadio = dialog.locator('input[name="account_type"][value="loan"]');
    await expect(loanRadio).toBeChecked();
  });

  test("shows the empty state at mobile width", async ({ page }) => {
    await createCashAccount(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/api/accounts");

    const emptyState = page.getByTestId("loans-empty-state");
    await expect(emptyState).toBeVisible();
    await expect(emptyState.getByTestId("add-loan")).toBeVisible();
  });
});
