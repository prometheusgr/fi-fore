import { test, expect } from "./fixtures";
import { createTransaction, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

/** #1251: ordinary money in is the text colour on a neutral card; green and pink are not money colours. */

const MONTH = getPreviousMonth();

test.describe("Days - money is neutral", () => {
  test("Money in so far is a neutral tile with text-coloured money (#2337)", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createTransaction(page, {
      date: `${MONTH}-05`,
      description: `Salary 1251 ${Date.now()}`,
      amount: 500,
    });

    await page.goto(`/days?month=${MONTH}&tab=cash`);
    await page.waitForLoadState("networkidle");

    const card = page.getByTestId("cash-tile-in");
    await expect(card).not.toHaveClass(/cash-tile-over/);
    await expect(card).not.toContainText(/Below zero|Over plan/);

    const colors = await card.evaluate((el) => ({
      amount: getComputedStyle(el.querySelector(".cash-tile-actual")!).color,
      body: getComputedStyle(document.body).color,
      tint: getComputedStyle(el).backgroundColor,
      surface: getComputedStyle(document.body).backgroundColor,
    }));
    expect(colors.amount).toBe(colors.body);
    expect(colors.tint).not.toBe("rgb(233, 245, 234)");
  });

  test("the income variable resolves to the text colour", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto(`/days?month=${MONTH}&tab=cash`);
    const same = await page.evaluate(() => {
      const probe = document.createElement("span");
      document.body.appendChild(probe);
      probe.style.color = "var(--income-color)";
      const income = getComputedStyle(probe).color;
      probe.style.color = "var(--text)";
      return income === getComputedStyle(probe).color;
    });
    expect(same).toBe(true);
  });
});
