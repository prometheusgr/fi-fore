import type { Locator, Page } from "@playwright/test";
import { planRow } from "./helpers/planItems";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

// #1022: at phone width the Days reconciliation rows and Month › Charges rows stack as cards.

const MONTH = getCurrentMonth();
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const LONG = "with a long merchant description that would push the table wide";
// The plan line says it differently, so its words suggest no match for the charge (#2338).
const LONG_PLAN = "for a lengthy subscription whose note keeps going past the edge";

async function expectNoPageScroll(page: Page) {
  const wide = await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth
      ? ""
      : [...document.querySelectorAll("body *")]
          .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
          .filter((el) => getComputedStyle(el.parentElement!).overflowX === "visible")
          .slice(0, 3)
          .map((el) => `${el.tagName}.${el.className}`)
          .join(" | "),
  );
  expect(wide).toBe("");
}

// Scrolls the window only: scrollIntoView would also scroll a wide table's own container sideways.
async function expectInsideViewport(page: Page, target: Locator) {
  await target.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 200));
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
}

async function expectRowFits(row: Locator) {
  const overflowing = await row.evaluate((el) => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1) return `${node.tagName}.${node.className} ${node.scrollWidth}>${node.clientWidth}`;
    }
    return "";
  });
  expect(overflowing).toBe("");
}

async function top(target: Locator): Promise<number> {
  return (await target.boundingBox())!.y;
}

async function bottom(target: Locator): Promise<number> {
  const box = (await target.boundingBox())!;
  return box.y + box.height;
}

async function seedReview(page: Page, stamp: number) {
  const category = `E2E-1022-${stamp}`;
  // Another category, so fi-fore suggests no match and each stays its own row (#2338).
  const spendCategory = `E2E-1022-Spend-${stamp}`;
  await createCategory(page, category);
  await createCategory(page, spendCategory);
  await createForecast(page, {
    category,
    amount: -4321,
    frequency: "once",
    target_month: MONTH,
    notes: `Plan ${stamp} ${LONG_PLAN}`,
  });
  await createTransaction(page, {
    date: `${MONTH}-03`,
    account: `Everyday Checking Account ${stamp}`,
    description: `Spend ${stamp} ${LONG}`,
    amount: -12.34,
    category: spendCategory,
  });
  await page.goto(`/days?month=${MONTH}`);
  await page.waitForLoadState("networkidle");
  return {
    forecastRow: page.locator(".unmatched-forecast-row").filter({ hasText: `Plan ${stamp}` }),
    transactionRow: page.locator(".unmatched-transaction-row").filter({ hasText: `Spend ${stamp}` }),
  };
}

test.describe("Phone card rows (#1022)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("a Days transaction row stacks description and amount, then its facts, then actions (#2046)", async ({ page }) => {
    await page.setViewportSize(PHONE);
    const { transactionRow } = await seedReview(page, Date.now());
    await expectNoPageScroll(page);
    await expectRowFits(transactionRow);

    const desc = transactionRow.locator(".txn-row-desc");
    const date = transactionRow.locator('[data-fact="date"]');
    const amount = transactionRow.locator(".txn-row-amount");
    const primary = transactionRow.locator(".btn-primary:visible");
    await expectInsideViewport(page, amount);
    await expectInsideViewport(page, primary);
    await expect(transactionRow.locator('[data-fact="account"]')).toBeVisible();

    expect(await bottom(desc)).toBeLessThanOrEqual((await top(date)) + 1);
    expect(await bottom(amount)).toBeLessThanOrEqual((await top(date)) + 1);
    expect(await bottom(date)).toBeLessThanOrEqual((await top(primary)) + 1);
  });

  test("a Days forecast row stacks category and amount, then its match and actions", async ({ page }) => {
    await page.setViewportSize(PHONE);
    const { forecastRow } = await seedReview(page, Date.now());
    await expectNoPageScroll(page);
    await expectRowFits(forecastRow);

    const desc = forecastRow.locator(".txn-row-desc");
    const amount = forecastRow.locator(".txn-row-amount");
    const primary = forecastRow.locator(".btn-primary:visible");
    await expectInsideViewport(page, amount);
    await expectInsideViewport(page, primary);
    expect(await top(desc)).toBeLessThan(await top(primary));
    expect(await bottom(amount)).toBeLessThanOrEqual((await top(primary)) + 1);
  });

  test("a reviewed row keeps its amount and Return action on screen", async ({ page }) => {
    await page.setViewportSize(PHONE);
    const stamp = Date.now();
    const { transactionRow } = await seedReview(page, stamp);
    await chooseOther(transactionRow, "Mark as reviewed");
    await expect(transactionRow).toHaveCount(0);
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.getByTestId("reviewed-items").locator("summary").click();

    const row = page.getByTestId("reviewed-items").getByTestId("txn-row").filter({ hasText: `Spend ${stamp}` });
    await expectNoPageScroll(page);
    await expectRowFits(row);
    const amount = row.locator(".txn-row-amount");
    const action = row.getByRole("button", { name: "Return to Needs Review" });
    await expectInsideViewport(page, amount);
    await expectInsideViewport(page, action);
    expect(await bottom(amount)).toBeLessThanOrEqual((await top(action)) + 1);
  });

  test("Plan items rows stack label and amount, with ⋯ on screen", async ({ page }) => {
    await page.setViewportSize(PHONE);
    const stamp = Date.now();
    const category = `E2E-1022-Charges-${stamp} ${LONG}`;
    await createCategory(page, category);
    await createForecast(page, {
      category,
      amount: -98765,
      frequency: "monthly",
      notes: `Note ${stamp} ${LONG}`,
    });
    await page.goto(`/api/forecasts?month=${MONTH}&show=not-seen`);
    await expectNoPageScroll(page);

    const row = planRow(page, `Note ${stamp}`);
    await expectRowFits(row);
    const amount = row.locator(".txn-row-amount");
    const more = row.getByRole("button", { name: /Other actions/ });
    await expectInsideViewport(page, amount);
    await expectInsideViewport(page, more);
    expect(await top(amount)).toBeLessThanOrEqual((await bottom(more)) + 1);
  });

  test("desktop uses the same stacked row markup, no table (#2046)", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const { transactionRow } = await seedReview(page, Date.now());
    expect(await transactionRow.evaluate((el) => el.tagName)).toBe("LI");
    await expect(transactionRow.locator("xpath=ancestor::table")).toHaveCount(0);
    await expect(transactionRow.locator(".txn-row-actions")).toBeVisible();
  });
});
