import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { chooseOther, reviewGroup } from "./helpers/needs-review";

/**
 * #979: a pair that looks like a transfer is one row with Pair and Not a transfer; Pair all takes
 * the unambiguous ones. Controller lifecycle: data-action only, bound once, survives view swaps.
 */

const MONTH = getCurrentMonth();
// A suggested pair is one row in Looks like a transfer (#2338).
const suggestions = (page: Page) => reviewGroup(page, "transfer").getByTestId("txn-row");

async function addPair(page, stamp: number, label: string, amount: number, day: string) {
  await createTransaction(page, {
    date: `${MONTH}-${day}`,
    description: `To PayPal ${label} ${stamp}`,
    amount: -amount,
    category: "Uncategorized",
    account: "Checking",
  });
  await createTransaction(page, {
    date: `${MONTH}-${day}`,
    description: `From bank ${label} ${stamp}`,
    amount,
    category: "Uncategorized",
    account: "PayPal",
  });
}

test.describe("Transfer pairing - suggestions", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    for (const name of ["Checking", "PayPal"]) {
      await page.request.post("/api/accounts", { data: { name, account_type: "cash" } });
    }
  });

  test("Pair turns a suggestion into a transfer and Unpair brings it back", async ({ page }) => {
    const stamp = Date.now();
    await addPair(page, stamp, "A", 53, "03");
    await createTransaction(page, {
      date: `${MONTH}-03`,
      description: `Vendor ${stamp}`,
      amount: -53,
      category: "Uncategorized",
      account: "PayPal",
    });
    await page.goto(`/days?month=${MONTH}`);

    const suggestion = suggestions(page);
    await expect(suggestion).toHaveCount(1);
    await expect(suggestion).toContainText("Checking");
    await expect(suggestion).toContainText("PayPal");
    expect(await page.locator("[data-action$='transfer'][onclick], [data-action='pair-all-transfers'][onclick]").count()).toBe(0);

    await suggestion.getByTestId("transfer-pair").click();
    await expect(suggestions(page)).toHaveCount(0);
    await page.getByTestId("transfer-items").locator("summary").click();
    await expect(page.getByTestId("transfer-item")).toHaveCount(2);
    await expect(page.locator(".unmatched-transaction-row", { hasText: `Vendor ${stamp}` })).toBeVisible();

    await page.getByTestId("transfer-unmark").first().click();
    await expect(suggestions(page)).toHaveCount(0);
    await expect(page.locator(".unmatched-transaction-row", { hasText: `To PayPal A ${stamp}` })).toBeVisible();
  });

  test("Not a transfer hides the suggestion and keeps both transactions in Needs Review", async ({ page }) => {
    const stamp = Date.now();
    await addPair(page, stamp, "B", 61, "04");
    await page.goto(`/days?month=${MONTH}`);

    await chooseOther(suggestions(page), "Not a transfer");
    await expect(suggestions(page)).toHaveCount(0);
    await page.reload();
    await expect(suggestions(page)).toHaveCount(0);
    await expect(page.locator(".unmatched-transaction-row", { hasText: `To PayPal B ${stamp}` })).toBeVisible();
  });

  test("Pair all shows only with several suggestions and pairs them in one click", async ({ page }) => {
    const stamp = Date.now();
    await addPair(page, stamp, "C", 71, "05");
    await page.goto(`/days?month=${MONTH}`);
    await expect(page.getByTestId("transfer-pair-all")).toHaveCount(0);

    await addPair(page, stamp, "D", 72, "06");
    await page.reload();
    await expect(page.getByTestId("transfer-pair-all")).toHaveText("Pair all 2");

    await page.getByTestId("transfer-pair-all").click();
    await expect(suggestions(page)).toHaveCount(0);
    await page.getByTestId("transfer-items").locator("summary").click();
    await expect(page.getByTestId("transfer-item")).toHaveCount(4);
  });
});
