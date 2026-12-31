import { test, expect } from "./fixtures";
import { createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

/**
 * #806: Mark as transfer follows the controller lifecycle: data-action delegation,
 * no inline handlers, and it keeps working once the view has been swapped.
 */

const MONTH = getCurrentMonth();

test.describe("Mark as transfer - controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    for (const [name, account_type] of [["Checking", "cash"], ["Visa", "credit"]]) {
      await page.request.post("/api/accounts", { data: { name, account_type } });
    }
  });

  test("uses data-action only, binds once, and survives a view swap", async ({ page }) => {
    const stamp = Date.now();
    for (const label of ["A", "B"]) {
      await createTransaction(page, {
        date: `${MONTH}-03`,
        description: `Payment ${label} ${stamp}`,
        amount: -50,
        category: "Uncategorized",
        account: "Checking",
      });
    }
    await page.goto(`/days?month=${MONTH}`);

    await expect(page.getByTestId("mark-as-transfer")).toHaveCount(2);
    expect(await page.locator('[data-action="mark-as-transfer"][onclick]').count()).toBe(0);

    // One click opens exactly one picker, never two.
    const rowA = page.locator(".unmatched-transaction-row", { hasText: `Payment A ${stamp}` });
    await chooseOther(rowA, "Mark as transfer");
    await expect(rowA.locator(".transfer-picker")).toHaveCount(1);
    await expect(rowA.getByTestId("transfer-account-select").locator("option", { hasText: "Checking" })).toHaveCount(0);

    // Cancel closes the picker back onto the row's Other button.
    await rowA.getByTestId("transfer-cancel").click();
    await expect(rowA.locator(".transfer-picker")).toHaveCount(0);
    await expect(rowA.getByTestId("row-other")).toBeFocused();

    // Mark A: the view swaps. B's button still works once, on the swapped-in DOM.
    await chooseOther(rowA, "Mark as transfer");
    await rowA.getByTestId("transfer-account-select").selectOption({ label: "Visa" });
    await rowA.getByTestId("transfer-save").click();
    await expect(page.getByTestId("transfer-items")).toBeVisible();

    const rowB = page.locator(".unmatched-transaction-row", { hasText: `Payment B ${stamp}` });
    await chooseOther(rowB, "Mark as transfer");
    await expect(rowB.locator(".transfer-picker")).toHaveCount(1);
  });

  test("shows a clear error when no account is chosen", async ({ page }) => {
    await createTransaction(page, {
      date: `${MONTH}-04`,
      description: `Payment C ${Date.now()}`,
      amount: -20,
      category: "Uncategorized",
      account: "Checking",
    });
    await page.goto(`/days?month=${MONTH}`);
    const row = page.locator(".unmatched-transaction-row", { hasText: "Payment C" });
    await chooseOther(row, "Mark as transfer");
    await row.getByTestId("transfer-save").click();
    await expect(row.getByTestId("transfer-error")).toContainText("Pick the other account");
  });
});
