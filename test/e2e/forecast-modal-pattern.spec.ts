import { test, expect } from "./fixtures";
import {
  createCategory,
  createTransaction,
  getCurrentMonth,
} from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

/**
 * #485 / #491: the Create Forecast dialog uses the shared modal pattern, and
 * an occurrence/starting month defaults to the transaction's month.
 */

test.describe("Create Forecast modal - shared pattern and month default", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const TRANSACTION_DAY = `${CURRENT_MONTH}-14`;

  async function openFromDays(page: import("@playwright/test").Page) {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const category = `E2E-FM-${stamp}`;
    const description = `E2E-ForecastModal-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, {
      date: TRANSACTION_DAY,
      description,
      amount: -42.5,
      category,
    });

    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");

    const row = page
      .locator(".unmatched-transaction-row")
      .filter({ hasText: description })
      .first();
    await expect(row).toBeVisible({ timeout: 5_000 });
    const opener = row.getByTestId("row-other");
    await chooseOther(row, "Create plan item");
    await expect(page.locator("#forecast-modal")).toBeVisible();
    return opener;
  }

  test("panel is opaque over a dimmed overlay", async ({ page }) => {
    await openFromDays(page);

    const panel = page.locator("#forecast-modal .modal-content");
    await expect(panel).toBeVisible();
    const background = await panel.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    expect(background).not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/);

    const overlay = await page
      .locator("#forecast-modal")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(overlay).toMatch(/rgba\(0, 0, 0, 0\.5\)/);
  });

  test("defaults the month field to the transaction month", async ({ page }) => {
    await openFromDays(page);

    const modal = page.locator("#forecast-modal");
    const monthGroup = modal.locator("#forecast-target-month-group");
    const monthInput = modal.locator("#forecast-target-month");

    // #1149: monthly shows its start too, pre-filled from the transaction's month.
    await expect(monthGroup).toBeVisible();
    await expect(modal.getByLabel("Starting Month")).toHaveValue(CURRENT_MONTH);

    await modal.locator("#forecast-frequency").selectOption("yearly");
    await expect(monthInput).toHaveValue(CURRENT_MONTH);

    await modal.locator("#forecast-frequency").selectOption("once");
    await expect(monthInput).toHaveValue(CURRENT_MONTH);

    await modal.locator("#forecast-frequency").selectOption("quarterly");
    await expect(monthInput).toHaveValue(CURRENT_MONTH);

    // A month the user picked survives frequency changes.
    await monthInput.fill("2025-01");
    await modal.locator("#forecast-frequency").selectOption("monthly");
    await modal.locator("#forecast-frequency").selectOption("yearly");
    await expect(monthInput).toHaveValue("2025-01");
  });

  test("fits a phone viewport without horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFromDays(page);

    const modal = page.locator("#forecast-modal");
    const panel = modal.locator(".modal-content");
    const viewport = page.viewportSize()!;
    const box = (await panel.boundingBox())!;

    expect(box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await expect(modal.getByRole("button", { name: "Create plan item" })).toBeVisible();

    const contentOverflows = await modal.evaluate((el) => {
      const panel = el.querySelector(".modal-content")!;
      return panel.scrollWidth > panel.clientWidth;
    });
    expect(contentOverflows).toBe(false);
  });

  test("Transactions page opens the shared modal with the transaction month", async ({
    page,
  }) => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const category = `E2E-FM-${stamp}`;
    const description = `E2E-ForecastModalTxn-${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, {
      date: TRANSACTION_DAY,
      description,
      amount: -42.5,
      category,
    });

    await page.goto("/api/transactions");
    await page.waitForLoadState("networkidle");

    const row = page.getByTestId("txn-row").filter({ hasText: description });
    await expect(row).toBeVisible({ timeout: 5_000 });
    await chooseOther(row, "Create plan item");

    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();
    await modal.locator("#forecast-frequency").selectOption("yearly");
    await expect(modal.locator("#forecast-target-month")).toHaveValue(
      CURRENT_MONTH,
    );
  });

  test("Escape and the close button dismiss it and restore focus", async ({
    page,
  }) => {
    const opener = await openFromDays(page);
    const modal = page.locator("#forecast-modal");

    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await expect(opener).toBeFocused();

    await opener.click();
    await page.locator('[role="menu"]:not([hidden])').getByRole("menuitem", { name: "Create plan item" }).click();
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "Close" }).click();
    await expect(modal).toBeHidden();
    await expect(opener).toBeFocused();
  });
});
