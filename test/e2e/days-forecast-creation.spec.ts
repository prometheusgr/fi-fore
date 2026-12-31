import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createTransaction,
  getCurrentMonth,
} from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

/**
 * E2E tests for forecast creation from transactions in Days view
 *
 * These tests verify that the forecast modal works correctly when
 * clicking the "Create Forecast" button on unmatched transactions.
 */

test.describe("Days View - Forecast Creation", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const UNIQUE_CATEGORY = `E2E-FC-${Date.now()}`;
  const UNIQUE_DESC = `E2E-ForecastCreate-${Date.now()}`;

  const ourRow = (page: Page) => page.locator(".unmatched-transaction-row").filter({ hasText: UNIQUE_DESC }).first();

  test.beforeEach(async ({ page }) => {
    // Create a unique category with no existing forecast so the transaction appears as unmatched
    await createCategory(page, UNIQUE_CATEGORY);

    // Create an unmatched transaction to ensure the "Create Forecast" button appears
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-14`,
      account: "Test Account",
      description: UNIQUE_DESC,
      amount: -67.5,
      category: UNIQUE_CATEGORY,
    });

    // Navigate to Days view
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
  });

  test("should show forecast modal when clicking Create Forecast button", async ({
    page,
  }) => {
    await chooseOther(ourRow(page), "Create plan item");

    // Verify modal appears
    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();

    // Verify modal has correct title
    await expect(
      modal.locator('h2:has-text("Create plan item")'),
    ).toBeVisible();

    // Verify form fields are present
    await expect(modal.locator("#forecast-category")).toBeVisible();
    await expect(modal.locator("#forecast-amount")).toBeVisible();
    await expect(modal.locator("#forecast-frequency")).toBeVisible();
  });

  test("should pre-fill modal with transaction data", async ({ page }) => {
    // Find our specific transaction row by unique description (use first() since
    // multiple beforeEach calls may create duplicate transactions in the same run)
    const ourTransactionRow = page
      .locator(".unmatched-transaction-row")
      .filter({ hasText: UNIQUE_DESC })
      .first();
    await expect(ourTransactionRow).toBeVisible({ timeout: 5_000 });

    await chooseOther(ourTransactionRow, "Create plan item");

    // Wait for modal
    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();

    // Verify amount is pre-filled with our transaction amount
    const amountInput = modal.locator("#forecast-amount");
    const amountValue = await amountInput.inputValue();
    expect(amountValue).toBeTruthy();
    expect(parseFloat(amountValue)).toBeCloseTo(-67.5, 1);

    // Verify notes is pre-filled with the description
    const notesInput = modal.locator("#forecast-notes");
    const notesValue = await notesInput.inputValue();
    expect(notesValue).toContain(UNIQUE_DESC);
  });

  test("should close modal when clicking cancel", async ({ page }) => {
    await chooseOther(ourRow(page), "Create plan item");
    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();

    // Click cancel button inside form-actions
    await modal.locator(".form-actions button.btn-secondary").click();

    // Verify modal is hidden
    await expect(modal).not.toBeVisible();
  });

  test("should have section tabs (#2336)", async ({ page }) => {
    const tabs = page.getByRole("navigation", { name: "Check-in sections" });
    await expect(tabs.getByRole("link", { name: /^Cash/ })).toBeVisible();
    await expect(tabs.getByRole("link", { name: /^Needs review/ })).toBeVisible();
    await expect(tabs.getByRole("link", { name: /^Categories/ })).toBeVisible();
  });
});
