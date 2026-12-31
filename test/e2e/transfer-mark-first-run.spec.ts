import fs from "node:fs";
import path from "node:path";
import { test, expect } from "./fixtures";
import { chooseOther } from "./helpers/needs-review";

/**
 * #806: a new household's first imported card payment is marked as a transfer without
 * creating a category, leaves spending, and can be unmarked in one click.
 */

const FIXTURE = path.join(process.cwd(), "test", "fixtures", "first-run-card-payment.csv");
const MONTH = "2004-03";

test.describe("First run: mark a card payment as a transfer", () => {
  test("marks, excludes it from spend, shows the badge, and unmarks in one click", async ({ page }) => {
    await page.goto("/days");
    await expect(page).toHaveURL(/\/first-run$/);
    await page.getByTestId("first-run-csv-link").click();
    await expect(page).toHaveURL(/\/first-run\/csv$/);
    await page.getByTestId("first-run-file").setInputFiles({
      name: "statement.csv",
      mimeType: "text/csv",
      buffer: fs.readFileSync(FIXTURE),
    });
    await page.getByTestId("first-run-account-name").fill("Checking");
    await page.getByTestId("first-run-upload-submit").click();
    await expect(page.getByTestId("first-run-mapping")).toBeVisible();
    await page.getByTestId("first-run-import").click();
    await expect(page.getByTestId("first-run-ratio")).toBeVisible();

    const created = await page.request.post("/api/accounts", {
      data: { name: "Visa", account_type: "credit" },
    });
    expect(created.ok()).toBe(true);

    const spend = async () =>
      (await (await page.request.get(`/api/reconciliation/data/${MONTH}`)).json()).data.summary
        .total_actual_expenses;
    expect(await spend()).toBe(-700);

    await page.goto(`/days?month=${MONTH}`);
    const row = page.locator(".unmatched-transaction-row", { hasText: "VISA CARD PAYMENT" });
    await chooseOther(row, "Mark as transfer");
    await row.getByTestId("transfer-account-select").selectOption({ label: "Visa" });
    await row.getByTestId("transfer-save").click();

    const transfers = page.getByTestId("transfer-items");
    await expect(transfers).toBeVisible();
    await transfers.locator("summary").click();
    const item = transfers.getByTestId("transfer-item");
    await expect(item).toContainText("VISA CARD PAYMENT");
    await expect(item.getByTestId("transfer-badge")).toBeVisible();
    await expect(item).toContainText("to Visa");
    await expect(page.locator(".unmatched-transaction-row", { hasText: "VISA CARD PAYMENT" })).toHaveCount(0);
    expect(await spend()).toBe(-300);

    await item.getByTestId("transfer-unmark").click();
    await expect(
      page.locator(".unmatched-transaction-row", { hasText: "VISA CARD PAYMENT" }),
    ).toBeVisible();
    await expect(page.getByTestId("transfer-items")).toHaveCount(0);
    expect(await spend()).toBe(-700);
  });
});
