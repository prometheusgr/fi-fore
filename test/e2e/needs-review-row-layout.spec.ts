import { test, expect } from "./fixtures";
import { createTransaction, getCurrentMonth } from "./helpers/test-data";

/** #1019, #2046: a Needs Review row names its account and keeps its date on one line. */

const MONTH = getCurrentMonth();

for (const width of [1280, 390]) {
  test.describe(`Needs Review row layout at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test("shows the account and a one-line short date", async ({ page }) => {
      const stamp = Date.now();
      const description = `Row layout ${stamp}`;
      await createTransaction(page, {
        date: `${MONTH}-03`,
        account: `Amex ${stamp}`,
        description,
        amount: -12,
      });
      await page.goto(`/days?month=${MONTH}`);
      await page.waitForLoadState("networkidle");

      const row = page
        .locator("#needs-review-section .unmatched-transaction-row")
        .filter({ hasText: description });
      await expect(row.locator('[data-fact="account"]')).toContainText(`Amex ${stamp}`);

      const date = row.locator('[data-fact="date"]');
      await expect(date).not.toContainText(/\d{4}/);
      const lines = await date.evaluate((el) => {
        const range = document.createRange();
        // The visible date only; the chip's screen-reader label sits off the line.
        range.selectNodeContents(el.lastChild!);
        return range.getClientRects().length;
      });
      expect(lines).toBe(1);
      await expect(row.locator(".txn-row-amount")).not.toHaveCSS("color", "rgb(220, 53, 69)");
    });
  });
}
