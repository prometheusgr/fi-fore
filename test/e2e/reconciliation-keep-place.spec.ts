import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  completeOnboarding,
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
} from "./helpers/test-data";
import { chooseOther, openFindMatch, showAllNoPlanRows } from "./helpers/needs-review";

/**
 * #489: acting on a Needs Review row re-renders the page without moving the
 * row that followed the acted-on item.
 */

const CURRENT_MONTH = getCurrentMonth();
const VIEW = "#needs-review-section";
const transactionRow = `${VIEW} .unmatched-transaction-row`;
const forecastRow = `${VIEW} .unmatched-forecast-row`;

async function seedTransactions(
  page: Page,
  category: string,
  count = 40,
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await createTransaction(page, {
      date: `${CURRENT_MONTH}-10`,
      description: `${category} Txn ${i}`,
      amount: -10 - i,
      category,
    });
  }
}

async function seedForecasts(
  page: Page,
  category: string,
  count = 20,
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await createForecast(page, {
      category,
      amount: -20 - i,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: `${category} Plan ${i}`,
    });
  }
}

async function openDays(page: Page): Promise<void> {
  await completeOnboarding(page);
  await page.goto(`/days?month=${CURRENT_MONTH}`);
  await page.waitForLoadState("networkidle");
  await showAllNoPlanRows(page);
}

function rowByIdSelector(selector: string, attribute: string, id: string) {
  return `${selector}:has(input[${attribute}="${id}"])`;
}

/**
 * Find a specific row, scroll it to a stable spot, and remember the row that
 * follows it (the row that should keep its screen position).
 */
async function anchorNextRow(
  page: Page,
  selector: string,
  text: string,
  attribute: "data-transaction-id" | "data-forecast-id",
): Promise<{ target: Locator; beforeTop: number }> {
  const target = page.locator(selector).filter({ hasText: text }).first();
  await expect(target).toBeVisible({ timeout: 5_000 });
  await target.evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top - 300);
  });

  const nextId = await target.evaluate(
    (el, attribute) =>
      el.nextElementSibling
        ?.querySelector(`input[${attribute}]`)
        ?.getAttribute(attribute) || "",
    attribute,
  );
  expect(nextId).not.toBe("");

  const next = page.locator(rowByIdSelector(selector, attribute, nextId)).first();
  await expect(next).toBeVisible();
  const beforeTop = await next.evaluate((el) =>
    el.getBoundingClientRect().top,
  );
  return { target, beforeTop };
}

async function expectNextRowInPlace(
  page: Page,
  selector: string,
  text: string,
  attribute: "data-transaction-id" | "data-forecast-id",
  beforeTop: number,
): Promise<void> {
  // restoreViewPosition() clears the saved anchor once it has scrolled to it.
  await page.waitForFunction(
    () => sessionStorage.getItem("reconAnchorRow") === null && sessionStorage.getItem("reconAnchorIndex") === null,
  );
  const next = page.locator(rowByIdSelector(selector, attribute, text)).first();
  await expect(next).toBeVisible({ timeout: 5_000 });
  const afterTop = await next.evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(afterTop - beforeTop)).toBeLessThan(20);
}

async function nextRowId(
  target: Locator,
  attribute: string,
): Promise<string> {
  return target.evaluate(
    (el, attribute) =>
      el.nextElementSibling
        ?.querySelector(`input[${attribute}]`)
        ?.getAttribute(attribute) || "",
    attribute,
  );
}

test.describe("Reconciliation - keep place after actions (#489)", () => {
  test("Create Forecast keeps the next row in place", async ({ page }) => {
    const category = `KeepPlaceCat-${Date.now()}`;
    await createCategory(page, category);
    await seedTransactions(page, category);
    await openDays(page);

    const { target, beforeTop } = await anchorNextRow(
      page,
      transactionRow,
      `${category} Txn 10`,
      "data-transaction-id",
    );
    const nextId = await nextRowId(target, "data-transaction-id");

    await chooseOther(target, "Create plan item");
    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();

    const reloaded = page.waitForResponse(
      (r) => r.url().includes("/days?") && r.request().method() === "GET",
    );
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/forecast/items") &&
          r.request().method() === "POST",
      ),
      modal.locator('button[type="submit"]').click(),
    ]);
    await expect(modal).toBeHidden({ timeout: 5_000 });
    await reloaded;

    await expectNextRowInPlace(
      page,
      transactionRow,
      nextId,
      "data-transaction-id",
      beforeTop,
    );
  });

  test("Mark as Reviewed keeps the next row in place", async ({ page }) => {
    const category = `KeepPlaceReview-${Date.now()}`;
    await createCategory(page, category);
    await seedTransactions(page, category);
    await openDays(page);

    const { target, beforeTop } = await anchorNextRow(
      page,
      transactionRow,
      `${category} Txn 10`,
      "data-transaction-id",
    );
    const nextId = await nextRowId(target, "data-transaction-id");

    await target.locator(".transaction-checkbox").check();
    const reloaded = page.waitForResponse(
      (r) => r.url().includes("/days?") && r.request().method() === "GET",
    );
    // The bulk bar is pinned in #487; click it without Playwright scrolling to it.
    await page
      .locator(`${VIEW} [data-action="mark-reviewed"]`)
      .evaluate((el: HTMLElement) => el.click());
    await reloaded;

    await expectNextRowInPlace(
      page,
      transactionRow,
      nextId,
      "data-transaction-id",
      beforeTop,
    );
  });

  test("Match keeps the next forecast row in place", async ({ page }) => {
    const category = `KeepPlaceMatch-${Date.now()}`;
    await createCategory(page, category);
    await seedForecasts(page, category);
    await seedTransactions(page, category, 20);
    await openDays(page);

    const { target, beforeTop } = await anchorNextRow(
      page,
      forecastRow,
      `${category} Plan 10`,
      "data-forecast-id",
    );
    const nextId = await nextRowId(target, "data-forecast-id");

    await openFindMatch(target);
    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible({ timeout: 5_000 });
    const select = page.locator("#match-modal-select");
    const firstOption = select.locator("option:not([value=''])").first();
    await expect(firstOption).toBeAttached({ timeout: 10_000 });
    const first = (await firstOption.getAttribute("value")) ?? "";
    expect(first).not.toBe("");
    await select.selectOption(first);

    const matchPosted = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/reconciliation/data/match") &&
        r.request().method() === "POST",
    );
    const reloaded = page.waitForResponse(
      (r) => r.url().includes("/days?") && r.request().method() === "GET",
    );
    await page.locator('[data-testid="match-modal-submit"]').click();
    await Promise.all([matchPosted, reloaded]);

    await expectNextRowInPlace(
      page,
      forecastRow,
      nextId,
      "data-forecast-id",
      beforeTop,
    );
  });

  test("Delay keeps the next forecast row in place", async ({ page }) => {
    const category = `KeepPlaceDelay-${Date.now()}`;
    await createCategory(page, category);
    await seedForecasts(page, category);
    await openDays(page);

    const { target, beforeTop } = await anchorNextRow(
      page,
      forecastRow,
      `${category} Plan 10`,
      "data-forecast-id",
    );
    const nextId = await nextRowId(target, "data-forecast-id");

    await target.getByTestId("row-other").click();
    await target.getByRole("menuitem", { name: "Delay" }).click();
    const delayed = page.waitForResponse(
      (r) => r.url().includes("/delay") && r.request().method() === "POST",
    );
    const reloaded = page.waitForResponse(
      (r) => r.url().includes("/days?") && r.request().method() === "GET",
    );
    await target.locator('[data-action="confirm-delay"]').click();
    await Promise.all([delayed, reloaded]);

    await expectNextRowInPlace(
      page,
      forecastRow,
      nextId,
      "data-forecast-id",
      beforeTop,
    );
  });
});
