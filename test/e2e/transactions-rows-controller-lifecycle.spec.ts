import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseOther } from "./helpers/needs-review";
import {
  createCategory,
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1105, #2428: the Transactions list runs through public/transactions-rows-controller.js, with no
// inline handlers, and keeps working once after the page arrives through an htmx swap.

async function seedRows(page: Page, days: string[] = ["05"]): Promise<string> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-RC-${stamp}`;
  const description = `E2E-RowCtl-${stamp}`;
  await createCategory(page, category);
  for (const day of days) {
    await createTransaction(page, { date: `${getCurrentMonth()}-${day}`, description: `${description} ${day}`, amount: -21, category });
  }
  return description;
}

const rowFor = (page: Page, description: string): Locator =>
  page.getByTestId("txn-row").filter({ hasText: description });

const listOf = (page: Page) => page.getByTestId("txn-row").locator(".txn-row-desc-text");

test.describe("Transactions rows - controller lifecycle (#1105, #2428)", () => {
  test("rows have no inline handlers", async ({ page }) => {
    const description = await seedRows(page);
    await page.goto("/api/transactions");
    const row = rowFor(page, description);
    await expect(row).toBeVisible();
    const inline = await row.evaluate((li) =>
      [li, ...Array.from(li.querySelectorAll("*"))].filter((el) =>
        Array.from(el.attributes).some((attr) => attr.name.startsWith("on")),
      ).length,
    );
    expect(inline).toBe(0);
  });

  test("Create plan item opens the plan item dialog once after arriving through an htmx swap", async ({ page }) => {
    const description = await seedRows(page);
    await page.goto("/days");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click());
    const row = rowFor(page, description);
    await expect(row).toBeVisible();

    await page.evaluate(() => {
      const w = window as unknown as { createForecastFromTransaction: (t: unknown) => void; forecastOpens: number };
      w.forecastOpens = 0;
      const open = w.createForecastFromTransaction;
      w.createForecastFromTransaction = (t) => {
        w.forecastOpens += 1;
        open(t);
      };
    });
    await chooseOther(row, "Create plan item");
    await expect(page.locator("#forecast-modal")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { forecastOpens: number }).forecastOpens)).toBe(1);
  });

  test("Delete opens the confirm dialog for that row", async ({ page }) => {
    const description = await seedRows(page);
    await page.goto("/api/transactions");
    await chooseOther(rowFor(page, description), "Delete");
    await expect(page.locator("#delete-modal")).toBeVisible();
    await expect(page.locator("#delete-transaction-description")).toHaveText(`${description} 05`);
  });

  test("Sort reorders the list and Next moves to the next page", async ({ page }) => {
    const description = await seedRows(page, ["03", "09"]);
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}&limit=1`);
    await expect(listOf(page)).toHaveText([`${description} 09`]);

    await Promise.all([page.waitForURL(/sort=date(%3A|:)ASC/), page.getByLabel("Sort").selectOption({ label: "Oldest first" })]);
    await expect(listOf(page)).toHaveText([`${description} 03`]);

    await Promise.all([page.waitForURL(/page=2/), page.getByRole("button", { name: "Next" }).click()]);
    await expect(listOf(page)).toHaveText([`${description} 09`]);
    await expect(page.getByLabel("Sort")).toHaveValue("date:ASC");
  });

  test("a row action reloads the list in place, keeping the page and its scroll", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    const description = await seedRows(page);
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}`);
    const row = rowFor(page, description);
    await expect(row.getByTestId("txn-row-status")).toHaveText("Needs review");
    await page.evaluate(() => ((window as unknown as { samePage: boolean }).samePage = true));
    await row.getByTestId("row-other").click();
    const scrollY = await page.evaluate(() => window.scrollY);

    await row.getByRole("menuitem", { name: "Mark as reviewed" }).click();
    const fresh = rowFor(page, description);
    await expect(fresh.getByTestId("txn-row-status")).toHaveText("Not in the plan");
    await expect(fresh.getByTestId("row-other")).toBeFocused();
    await expect(page.getByTestId("needs-review-error")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { samePage?: boolean }).samePage)).toBe(true);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrollY)).toBeLessThan(5);
  });

  test("deleting a row reloads the page it was on (#2483)", async ({ page }) => {
    const description = await seedRows(page, ["02", "03", "04", "05"]);
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}&limit=2&page=2`);
    await expect(listOf(page)).toHaveCount(2);
    await chooseOther(page.getByTestId("txn-row").first(), "Delete");
    await page.getByRole("button", { name: "Delete Transaction" }).click();
    await expect(listOf(page)).toHaveCount(2);
    await expect(page).toHaveURL(/page=2/);
  });
});
