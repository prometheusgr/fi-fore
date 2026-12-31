import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

const CURRENT_MONTH = getCurrentMonth();

async function seed(page: Page) {
  const stamp = `${Date.now()}`;
  const category = `E2E-1437 ${stamp}`;
  await createCategory(page, category);
  await createForecast(page, { category, amount: -40, frequency: "monthly", notes: `Plan ${stamp}` });
  await createTransaction(page, { date: `${CURRENT_MONTH}-07`, description: `Charge ${stamp}`, amount: -40, category });
  await page.goto(`/days?month=${CURRENT_MONTH}`);
  return stamp;
}

test.describe("Find Match modal tells forecasts and transactions apart (#1437)", () => {
  test("opened from a forecast, the header and every row are marked Transaction", async ({ page }) => {
    const stamp = await seed(page);
    // The plan line sits on its suggested charge's row; its own Find Match is under Other (#2338).
    const row = page.getByTestId("review-group-suggested").getByTestId("txn-row").filter({ hasText: `Charge ${stamp}` });
    await chooseOther(row, "Match plan to another charge");
    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible();

    await expect(modal.getByTestId("match-modal-record-type")).toHaveText(/Transaction/);
    await expect(modal.getByTestId("match-modal-record-type")).toHaveAttribute("data-record-type", "transaction");
    const options = modal.locator("#match-modal-select option[value]:not([value=''])");
    await expect.poll(() => options.count()).toBeGreaterThan(0);
    for (const option of await options.all()) {
      await expect(option).toHaveAttribute("data-record-type", "transaction");
      await expect(option).toHaveText(/^(★+ )?Transaction · /);
    }
  });

  test("opened from a transaction, the header and every row are marked Plan item", async ({ page }) => {
    const stamp = await seed(page);
    const row = page.locator("#needs-review-section .unmatched-transaction-row").filter({ hasText: `Charge ${stamp}` });
    await chooseOther(row, "Find Match");
    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible();

    await expect(modal.getByTestId("match-modal-record-type")).toHaveText(/Plan item/);
    await expect(modal.getByTestId("match-modal-record-type")).toHaveAttribute("data-record-type", "forecast");
    const options = modal.locator("#match-modal-select option[value]:not([value=''])");
    await expect.poll(() => options.count()).toBeGreaterThan(0);
    for (const option of await options.all()) {
      await expect(option).toHaveAttribute("data-record-type", "forecast");
      await expect(option).toHaveText(/^(★+ )?Plan item · /);
    }
  });
});
