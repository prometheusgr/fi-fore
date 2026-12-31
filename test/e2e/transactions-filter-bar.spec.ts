import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, seedOnboardedHousehold } from "./helpers/test-data";
import { openSampleFromSetup } from "./helpers/sample";

// #2429: search, Filters and Show chips replace the filter card and tiles; filters live in the address.

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

const firstRow = (page: Page) => page.getByTestId("txn-row").first();
const showChip = (page: Page, name: RegExp) => page.getByRole("group", { name: "Show" }).getByRole("button", { name });

async function openSampleHousehold(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  await openSampleFromSetup(page);
}

async function expectFirstRowAboveTheFold(page: Page, height: number): Promise<void> {
  await page.goto("/api/transactions");
  const box = (await firstRow(page).boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(height);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

// The page stays the same document through a filter change: htmx swaps the results in.
async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __sameDocument: boolean }).__sameDocument = true;
  });
}

async function expectSameDocument(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument)).toBe(true);
}

async function seedRows(page: Page): Promise<string> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await createCategory(page, `FB-Cat-${stamp}`);
  await createTransaction(page, { date: "2025-02-10", description: `FB Alpha ${stamp}`, amount: -12.5, category: `FB-Cat-${stamp}` });
  await createTransaction(page, { date: "2025-03-11", description: `FB Beta ${stamp}`, amount: -40 });
  return stamp;
}

test.describe("Transactions filter bar (#2429)", () => {
  test.describe("at 1280 px", () => {
    test.use({ viewport: DESKTOP });

    test("shows the first row on the first screen of the sample household", async ({ page }) => {
      await openSampleHousehold(page);
      await expectFirstRowAboveTheFold(page, DESKTOP.height);
      await expect(page.getByRole("heading", { name: "Transactions" })).toHaveCount(1);
      await expect(page.getByTestId("txn-range")).toContainText("money in +$");
    });

    test("Show chips filter to what their count says and keep the counts", async ({ page }) => {
      await openSampleHousehold(page);
      await page.goto("/api/transactions");
      const matched = showChip(page, /^Matched \d+$/);
      const count = Number((await matched.textContent())!.replace(/\D+/g, ""));
      await markDocument(page);
      await matched.click();
      await expect(page).toHaveURL(/show=matched/);
      await expect(showChip(page, /^Matched \d+$/)).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("txn-range")).toContainText(`${count} transaction`);
      await expect(page.getByTestId("txn-row-status").first()).toHaveText(/^Matched/);
      await expectSameDocument(page);
    });

    test("each Show chip's count reads in the chip's own text color", async ({ page }) => {
      await openSampleHousehold(page);
      await page.goto("/api/transactions");
      const colors = await page.getByRole("group", { name: "Show" }).getByRole("button").evaluateAll((chips) =>
        chips.map((chip) => [getComputedStyle(chip).color, getComputedStyle(chip.querySelector(".segment-count")!).color]),
      );
      for (const [chip, count] of colors) expect(count).toBe(chip);
    });

    test("search filters as you type, keeps focus in the box, and Back restores the list", async ({ page }) => {
      const stamp = await seedRows(page);
      await page.goto(`/api/transactions?description=${stamp}`);
      await expect(page.getByTestId("txn-row")).toHaveCount(2);
      await markDocument(page);

      const search = page.getByRole("searchbox", { name: "Search transactions" });
      await search.fill(`Alpha ${stamp}`);
      await expect(page).toHaveURL(new RegExp(`description=Alpha`));
      await expect(page.getByTestId("txn-row")).toHaveCount(1);
      await expect(search).toBeFocused();
      await expectSameDocument(page);

      await page.goBack();
      await expect(page).not.toHaveURL(/description=Alpha/);
      await expect(page.getByTestId("txn-row")).toHaveCount(2);
      await expect(page.getByRole("searchbox", { name: "Search transactions" })).toHaveValue(stamp);
    });

    test("finds a row by its category or its amount", async ({ page }) => {
      const stamp = await seedRows(page);
      await page.goto(`/api/transactions?description=FB-Cat-${stamp}`);
      await expect(page.getByTestId("txn-row")).toHaveCount(1);
      await expect(page.getByTestId("txn-row")).toContainText(`FB Alpha ${stamp}`);
      await page.goto("/api/transactions?description=12.50");
      await expect(page.getByTestId("txn-row").filter({ hasText: `FB Alpha ${stamp}` })).toHaveCount(1);
    });

    test("Filters opens the panel; a category picked there filters in place and stays in the address", async ({ page }) => {
      const stamp = await seedRows(page);
      await page.goto(`/api/transactions?description=${stamp}`);
      const toggle = page.getByRole("button", { name: "Filters" });
      await expect(page.getByTestId("txn-filter-panel")).toBeHidden();
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await markDocument(page);
      await page.getByTestId("txn-filter-panel").getByLabel("Category", { exact: true }).selectOption({ label: `FB-Cat-${stamp}` });
      await expect(page).toHaveURL(new RegExp(`category=FB-Cat-${stamp}`));
      await expect(page.getByTestId("txn-row")).toHaveCount(1);
      await expect(page.getByTestId("txn-filter-panel")).toBeVisible();
      await expectSameDocument(page);

      await page.reload();
      await expect(page.getByTestId("txn-row")).toHaveCount(1);
      await expect(page.getByTestId("txn-filter-panel").getByLabel("Category", { exact: true })).toHaveValue(`FB-Cat-${stamp}`);
    });

    test("a month and category link lands on that month's rows in that category", async ({ page }) => {
      const stamp = await seedRows(page);
      await page.goto(`/api/transactions?dateFrom=2025-02-01&dateTo=2025-02-28&category=FB-Cat-${stamp}`);
      await expect(page.getByTestId("txn-row")).toHaveCount(1);
      await expect(page.getByTestId("txn-range")).toContainText("1 transaction, Feb 1, 2025 to Feb 28, 2025");
    });
  });

  test.describe("at 390 px", () => {
    test.use({ viewport: PHONE });

    test("shows the first row on the first screen of the sample household, with no side scroll", async ({ page }) => {
      await openSampleHousehold(page);
      await expectFirstRowAboveTheFold(page, PHONE.height);
    });

    test("Show chips are 44px tall and filter in place", async ({ page }) => {
      await openSampleHousehold(page);
      await page.goto("/api/transactions");
      const transfers = showChip(page, /^Transfers \d+$/);
      expect((await transfers.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await transfers.click();
      await expect(page).toHaveURL(/show=transfer/);
      await expect(page.getByTestId("txn-row-status").first()).toHaveText(/^Transfer/);
    });
  });
});
