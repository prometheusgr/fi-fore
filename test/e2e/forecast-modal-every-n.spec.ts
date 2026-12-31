import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

// Creating a forecast from a transaction offers Every few months with Repeats every (#1533).

test("Create Forecast from a Days transaction saves an every-3-months bill", async ({ page }) => {
  const month = getCurrentMonth();
  const category = `E2E-ModalN-${Date.now()}`;
  const description = `E2E-ModalN-Txn-${Date.now()}`;
  await createCategory(page, category);
  await createTransaction(page, { date: `${month}-14`, description, amount: -90, category });

  await page.goto(`/days?month=${month}`);
  const row = page.locator(".unmatched-transaction-row", { hasText: description });
  await chooseOther(row, "Create plan item");
  const modal = page.locator("#forecast-modal");
  await expect(modal).toBeVisible();

  const repeats = modal.getByLabel("Repeats every (months) *");
  await expect(repeats).toBeHidden();
  await modal.getByLabel("Frequency *").selectOption({ label: "Every few months" });
  await expect(repeats).toBeVisible();
  await repeats.fill("3");
  await expect(modal.getByLabel("First Month *")).toHaveValue(month);

  const [saved] = await Promise.all([
    page.waitForResponse((resp) => resp.url().endsWith("/api/forecast/items") && resp.request().method() === "POST"),
    modal.locator('button[type="submit"]').click(),
  ]);
  const body = await saved.json();
  expect(body.data.item).toMatchObject({ frequency: "monthly", interval_months: 3, target_month: month });
});
