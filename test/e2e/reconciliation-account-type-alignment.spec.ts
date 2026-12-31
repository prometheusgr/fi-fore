import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
} from "./helpers/test-data";
import { suggestedRow } from "./helpers/needs-review";

/**
 * E2E tests for Account Type Alignment Prompts
 *
 * These tests verify that when matching a forecast to a transaction
 * with a different account type, the user is prompted appropriately.
 */

test.describe("Reconciliation - Account Type Alignment", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const UNIQUE_CATEGORY = `E2E-AcctType-${Date.now()}`;

  let forecastId: number;

  test.beforeEach(async ({ page }) => {
    // Create a cash forecast and a credit transaction to guarantee account type mismatch
    await createCategory(page, UNIQUE_CATEGORY);

    const forecast = await createForecast(page, {
      category: UNIQUE_CATEGORY,
      amount: -50,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: "E2E account type alignment test",
      account_type: "cash",
    });
    forecastId = forecast.id;

    // A transaction naming an account nobody has creates it as cash (#1724), so the credit account comes first.
    await page.request.post("/api/accounts", { data: { name: "Test Credit Card", account_type: "credit" } });
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-12`,
      account: "Test Credit Card",
      description: `${UNIQUE_CATEGORY} credit purchase`,
      amount: -50,
      category: UNIQUE_CATEGORY,
    });

    // Capture console logs from the page
    page.on("console", (msg) => {
      console.log(`BROWSER ${msg.type()}: ${msg.text()}`);
    });

    // Navigate to the reconciliation/days page
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");
  });

  test.afterEach(async ({ page }) => {
    if (forecastId) {
      await deleteForecast(page, forecastId);
    }
  });

  test("should show inline suggestion after removing account type filter", async ({
    page,
  }) => {
    // Look for our specific forecast row
    const forecastRow = suggestedRow(page, forecastId);
    await expect(forecastRow).toBeVisible({ timeout: 5_000 });

    // The suggestion sits on the charge's row and names the plan line under it (#2338, #2383).
    await expect(forecastRow.locator(".match-cmp")).toContainText("E2E account type alignment test");
  });

  test("should create match and update forecast when user accepts account type change", async ({
    page,
  }) => {
    const forecastRow = suggestedRow(page, forecastId);
    await expect(forecastRow).toBeVisible({ timeout: 5_000 });

    // Click inline "Confirm" button if available
    const confirmButton = forecastRow.locator("button.btn-confirm-inline");
    const hasConfirmButton = await confirmButton.count();
    const matchPosted = page.waitForResponse(
      (r) => r.url().endsWith("/api/reconciliation/data/match") && r.request().method() === "POST",
    );

    if (hasConfirmButton === 0) {
      // No inline confirm - use Find Match modal instead
      const findMatchBtn = forecastRow.locator(".btn-find-match");
      await findMatchBtn.click();

      const modal = page.locator("#match-modal");
      await expect(modal).toBeVisible({ timeout: 5_000 });

      // Wait for options and select first one
      const select = page.locator("#match-modal-select");
      await page.waitForFunction(
        () => {
          const sel = document.getElementById(
            "match-modal-select",
          ) as HTMLSelectElement | null;
          if (!sel) return false;
          return Array.from(sel.options).some((o) => o.value && o.value !== "");
        },
        { timeout: 5_000 },
      );

      const options = await select.locator("option").all();
      for (const opt of options) {
        const val = await opt.getAttribute("value");
        if (val && val !== "") {
          await select.selectOption(val);
          break;
        }
      }

      // Alignment questions sit in the dialog (#1546): tick each, then match.
      await page.getByTestId("match-modal-submit").click();
      const step = modal.getByTestId("match-modal-alignment");
      await page.waitForFunction(
        () =>
          !document.getElementById("match-modal")?.classList.contains("active") ||
          !(document.querySelector('[data-testid="match-modal-alignment"]') as HTMLElement | null)?.hidden,
      );
      if (await step.isVisible()) {
        for (const box of await step.getByRole("checkbox").all()) await box.check();
        await page.getByTestId("match-modal-submit").click();
      }
    } else {
      // Accept all dialogs
      page.on("dialog", async (dialog) => {
        await dialog.accept();
      });

      await confirmButton.click();
      // The credit row's type differs from the cash forecast, so Confirm asks in the dialog first (#1579).
      const step = page.getByTestId("match-modal").getByTestId("match-modal-alignment");
      await expect(step).toBeVisible();
      for (const box of await step.getByRole("checkbox").all()) await box.check();
      await page.getByTestId("match-modal-submit").click();
    }

    await matchPosted;
    await page.waitForLoadState("networkidle");

    // Verify the forecast is no longer in the unmatched list
    const updatedRow = suggestedRow(page, forecastId);
    await expect(updatedRow).toHaveCount(0, { timeout: 5_000 });
  });

  test("inline Confirm asks the account-type question in the dialog, not with confirm() (#1579)", async ({ page }) => {
    const dialogs: string[] = [];
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    // Already there when an earlier test made it; the transaction's type comes from this row.
    await page.request.post("/api/accounts", { data: { name: "Test Credit Card", account_type: "credit" } });
    await page.reload();
    const forecastRow = suggestedRow(page, forecastId);
    await forecastRow.getByRole("button", { name: "Accept" }).click();

    const modal = page.getByTestId("match-modal");
    await expect(modal.getByRole("heading", { name: "Confirm Match" })).toBeVisible();
    const step = modal.getByTestId("match-modal-alignment");
    await expect(step).toContainText("Use Credit for future");
    await step.getByRole("checkbox").check();

    const [matchRequest] = await Promise.all([
      page.waitForRequest((req) => req.url().endsWith("/api/reconciliation/data/match")),
      page.getByTestId("match-modal-submit").click(),
    ]);
    expect(matchRequest.postDataJSON()).toMatchObject({ forecastItemId: forecastId, updateAccountType: true });
    await expect(forecastRow).toHaveCount(0, { timeout: 5_000 });
    expect(dialogs).toEqual([]);
  });
});
