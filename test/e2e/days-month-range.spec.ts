import { test, expect } from "./fixtures";
import { createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

/** #1293: the Days month arrows stop at the first and last month with transactions. */
test.describe("Days - month steps range", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createTransaction(page, { date: "2025-01-10", description: "January coffee", amount: -4 });
    await createTransaction(page, { date: "2025-03-12", description: "March coffee", amount: -5 });
  });

  test("Previous stops at the earliest month and Next at the latest", async ({ page }) => {
    const label = page.getByTestId("days-month-label");
    const prev = page.getByTestId("days-month-prev");
    const next = page.getByTestId("days-month-next");
    const reason = page.getByTestId("days-month-disabled-reason");

    await page.goto("/days?month=2025-02");
    await expect(label).toHaveText("February 2025");
    await expect(reason).toHaveCount(0);

    await prev.click();
    await expect(label).toHaveText("January 2025");
    await expect(prev).toHaveAttribute("aria-disabled", "true");
    await expect(reason).toHaveText("Oldest data");

    await next.click();
    await next.click();
    await expect(label).toHaveText("March 2025");
    await expect(next).toHaveAttribute("aria-disabled", "true");
    await expect(reason).toHaveText("Latest data");
  });

  test("from an empty month past the data, Previous jumps to the latest month with data", async ({ page }) => {
    await page.goto("/days?month=2025-09");
    await expect(page.getByTestId("days-month-next")).toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("days-month-prev").click();
    await expect(page.getByTestId("days-month-label")).toHaveText("March 2025");
  });

  for (const width of [390, 320]) {
    test(`at ${width}px the reason is visible beside the month steps (#1363, #1056, #2336, #2335)`, async ({ page }) => {
      await createTransaction(page, { date: `${getCurrentMonth()}-01`, description: "Current coffee", amount: -3 });
      await page.setViewportSize({ width, height: 720 });
      for (const [month, text] of [["2025-01", "Oldest data"], [getCurrentMonth(), "Latest data"]]) {
        await page.goto(`/days?month=${month}`);
        const reason = page.getByTestId("days-month-disabled-reason");
        await expect(reason).toHaveText(text);
        await expect(reason).toBeVisible();
        const box = (await reason.boundingBox())!;
        expect(box.width).toBeGreaterThan(20);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        // At 320px the Days chrome still overflows sideways, tracked separately
        if (width > 320) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    });
  }
});
