import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseOther } from "./helpers/needs-review";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #2428: every transaction sits on the compact shared row, one line at desktop width and three short lines on a phone.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

interface Seeded {
  stamp: string;
  category: string;
  other: string;
  open: string;
}

async function seed(page: Page): Promise<Seeded> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-CR-${stamp}`;
  const other = `E2E-CR-Other-${stamp}`;
  await createCategory(page, category);
  await createCategory(page, other);
  const open = `Hardware Depot with a rather long store name ${stamp}`;
  await createTransaction(page, { date: `${getCurrentMonth()}-05`, description: open, amount: -1234.56, category });
  return { stamp, category, other, open };
}

const rowFor = (page: Page, description: string): Locator => page.getByTestId("txn-row").filter({ hasText: description });

async function openList(page: Page, stamp: string): Promise<void> {
  await page.goto(`/api/transactions?description=${encodeURIComponent(stamp)}`);
}

async function expectInView(page: Page, targets: Locator[], width: number): Promise<void> {
  for (const target of targets) {
    const box = await target.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  }
}

async function lineHeight(target: Locator): Promise<number> {
  return target.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || el.getBoundingClientRect().height);
}

test.describe("Transactions compact row (#2428)", () => {
  test.describe("at 1280 px", () => {
    test.use({ viewport: DESKTOP });

    test("sits on one line: description, tag, date, account, category, bucket, amount, Find Match and ⋯", async ({ page }) => {
      const { stamp, open } = await seed(page);
      await openList(page, stamp);
      const row = rowFor(page, open);
      await expect(row.getByTestId("txn-row-status")).toHaveText("Needs review");
      await expect(page.getByTestId("txn-month-heading")).toHaveText(/^This month · /);

      const box = (await row.boundingBox())!;
      expect(box.height).toBeLessThanOrEqual(48);
      const parts = [
        row.locator('[data-fact="date"]'),
        row.locator('[data-fact="account"]'),
        row.locator('[data-fact="category"]'),
        row.locator('[data-fact="bucket"]'),
        row.locator(".txn-row-amount"),
        row.getByRole("button", { name: "Find Match" }),
        row.getByRole("button", { name: `Other actions for ${open}` }),
      ];
      for (const part of parts) {
        const partBox = (await part.boundingBox())!;
        expect(partBox.y).toBeGreaterThanOrEqual(box.y);
        expect(partBox.y + partBox.height).toBeLessThanOrEqual(box.y + box.height + 1);
      }
      const date = row.locator('[data-fact="date"]');
      expect((await date.boundingBox())!.height).toBeLessThan((await lineHeight(date)) * 1.5);
      await expect(page.locator("table.transactions-grid")).toHaveCount(0);
      await expect(page.locator("#scroll-to-top-btn")).toHaveCount(0);
    });

    test("the category pencil opens the shared picker and Save swaps the row in place", async ({ page }) => {
      const { stamp, open, other } = await seed(page);
      await openList(page, stamp);
      const row = rowFor(page, open);
      const pencil = row.getByRole("button", { name: `Change category of ${open}` });

      await pencil.click();
      const picker = row.getByTestId("txn-row-picker");
      await expect(picker.getByTestId("select-search-input").first()).toBeFocused();
      await picker.getByLabel("Category", { exact: true }).selectOption(other);
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/api/transaction-rows/") && r.ok()),
        picker.getByTestId("txn-row-save").click(),
      ]);

      const fresh = rowFor(page, open);
      await expect(fresh.locator('[data-fact="category"] .txn-row-value')).toHaveText(other);
      await expect(fresh.getByTestId("txn-row-picker")).toHaveCount(0);
      await expect(fresh.getByRole("button", { name: `Change category of ${open}` })).toBeFocused();
      await expect(fresh).toHaveAttribute("data-surface", "transactions");
    });

    test("Find Match opens the match dialog for the row", async ({ page }) => {
      const { stamp, open } = await seed(page);
      await openList(page, stamp);
      await rowFor(page, open).getByRole("button", { name: "Find Match" }).click();
      await expect(page.getByTestId("match-modal")).toBeVisible();
    });

    test("a matched row names its plan item, and Unmatch under ⋯ returns it to Needs review", async ({ page }) => {
      const { stamp, category } = await seed(page);
      const description = `Matched charge ${stamp}`;
      const { id } = await createTransaction(page, { date: `${getCurrentMonth()}-07`, description, amount: -50, category });
      const forecast = await createForecast(page, { category, amount: -50, frequency: "monthly", target_month: getCurrentMonth(), notes: "Gym" });
      await createMatch(page, { forecastItemId: forecast.id, transactionId: id, forecastMonth: getCurrentMonth() });

      await openList(page, stamp);
      const row = rowFor(page, description);
      await expect(row.getByTestId("txn-row-status")).toHaveText("Matched: Gym");
      await expect(row.locator(".btn-primary")).toHaveCount(0);

      page.once("dialog", (dialog) => void dialog.accept());
      await chooseOther(row, "Unmatch from Gym");
      await expect(rowFor(page, description).getByTestId("txn-row-status")).not.toHaveText("Matched: Gym");
    });

    test("each transfer leg links to the other, which lands highlighted", async ({ page }) => {
      const { stamp } = await seed(page);
      const out = await createTransaction(page, { date: `${getCurrentMonth()}-12`, account: "Checking", description: `Card payment ${stamp}`, amount: -277.91 });
      const into = await createTransaction(page, { date: `${getCurrentMonth()}-13`, account: "Rewards Card", description: `Payment received ${stamp}`, amount: 277.91 });
      const paired = await page.request.post("/api/transfers/pair", {
        data: { first_transaction_id: out.id, second_transaction_id: into.id },
      });
      expect(paired.ok()).toBe(true);

      await openList(page, stamp);
      const outRow = rowFor(page, `Card payment ${stamp}`);
      await expect(outRow.getByTestId("txn-row-status")).toHaveText("Transfer to Rewards Card");
      await expect(rowFor(page, `Payment received ${stamp}`).getByTestId("txn-row-status")).toHaveText("Transfer from Checking");

      await withHtmxSwap(page, () => outRow.getByTestId("txn-row-other-leg").click());
      await expect(page).toHaveURL(new RegExp(`highlight=${into.id}`));
      const landed = page.locator(`[data-testid="txn-row"][data-transaction-id="${into.id}"]`);
      await expect(landed).toHaveAttribute("data-highlighted", "true");
      await expect(landed).toBeFocused();
    });
  });

  test.describe("at 390 px", () => {
    test.use({ viewport: PHONE });

    test("folds with no side scroll, the amount, Find Match and ⋯ in view, and the date on one line", async ({ page }) => {
      const { stamp, open } = await seed(page);
      await openList(page, stamp);
      const row = rowFor(page, open);
      await expect(row).toBeVisible();

      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
      await expectInView(
        page,
        [row.locator(".txn-row-amount"), row.getByRole("button", { name: "Find Match" }), row.getByRole("button", { name: `Other actions for ${open}` })],
        PHONE.width,
      );
      const date = row.locator('[data-fact="date"]');
      expect((await date.boundingBox())!.height).toBeLessThan((await lineHeight(date)) * 1.5);

      await row.getByRole("button", { name: `Other actions for ${open}` }).click();
      const menu = row.getByRole("menu");
      await expect(menu).toBeVisible();
      await expectInView(page, [menu], PHONE.width);
    });
  });
});
