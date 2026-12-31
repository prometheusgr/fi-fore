import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import type { AppWindow } from "./helpers/browser-globals";

/**
 * E2E tests for navigation to/from Transactions view
 *
 * These tests verify that navigating between views doesn't cause
 * JavaScript errors due to duplicate variable declarations.
 *
 * Prerequisites:
 * - App must be running via the fixture (automatic)
 * - Test database with transactions
 */

test.describe("Transactions View Navigation", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("should not throw duplicate declaration error when navigating from Days to Transactions", async ({
    page,
  }) => {
    // Listen for console errors
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    // Listen for page errors
    const pageErrors: Error[] = [];
    page.on("pageerror", (error) => {
      pageErrors.push(error);
    });

    // 1. Navigate to Days view first
    await page.goto("/days");
    await page.waitForLoadState("networkidle");

    // 2. Navigate to Transactions from its sidebar entry (#1565)
    await page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click();
    await page.waitForLoadState("networkidle");

    // 3. Verify no JavaScript errors occurred
    const duplicateDeclarationErrors = pageErrors.filter((err) =>
      err.message.includes("has already been declared")
    );

    expect(duplicateDeclarationErrors).toHaveLength(0);

    const syntaxErrors = consoleErrors.filter((err) =>
      err.includes("SyntaxError")
    );

    expect(syntaxErrors).toHaveLength(0);

    // 4. Verify page functionality still works
    await expect(page.locator("h1")).toContainText("Transactions");
    await expect(page.locator("#transactions-data")).toBeVisible();
  });

  test("should verify TransactionState is initialized correctly", async ({
    page,
  }) => {
    await page.goto("/api/transactions");
    await page.waitForLoadState("networkidle");

    // Verify page loads successfully
    await expect(page.locator("h1")).toContainText("Transactions");

    // Verify JavaScript state is initialized correctly
    const stateExists = await page.evaluate(() => {
      return (window as unknown as AppWindow).TransactionState !== undefined;
    });

    expect(stateExists).toBe(true);
  });
});
