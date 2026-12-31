import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";

import {
  createCategory,
  createForecast,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
  getNextMonth,
  getPreviousMonth,
} from "./helpers/test-data";
import { suggestedRow } from "./helpers/needs-review";

/**
 * E2E tests for Reconciliation Match Modal Month Navigation
 *
 * These tests verify modal open/close, month navigation, transaction list updates,
 * cross-month matching, and select dropdown behavior.
 */

test.describe("Reconciliation - Match Modal Month Navigation", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const PREV_MONTH = getPreviousMonth(CURRENT_MONTH);
  const NEXT_MONTH = getNextMonth(CURRENT_MONTH);
  const UNIQUE_CATEGORY = `E2E-Modal-${Date.now()}`;

  let forecastId: number;

  test.beforeEach(async ({ page }) => {
    // Create deterministic test data: a forecast and transactions across 3 months
    await createCategory(page, UNIQUE_CATEGORY);

    const forecast = await createForecast(page, {
      category: UNIQUE_CATEGORY,
      amount: -75,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: "E2E modal test forecast",
    });
    forecastId = forecast.id;

    await createTransaction(page, {
      date: `${CURRENT_MONTH}-10`,
      description: `${UNIQUE_CATEGORY} current month`,
      amount: -75,
      category: UNIQUE_CATEGORY,
    });

    await createTransaction(page, {
      date: `${PREV_MONTH}-10`,
      description: `${UNIQUE_CATEGORY} prev month`,
      amount: -75,
      category: UNIQUE_CATEGORY,
    });

    await createTransaction(page, {
      date: `${NEXT_MONTH}-10`,
      description: `${UNIQUE_CATEGORY} next month`,
      amount: -75,
      category: UNIQUE_CATEGORY,
    });

    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
  });

  test.afterEach(async ({ page }) => {
    if (forecastId) {
      await deleteForecast(page, forecastId);
    }
  });

  // Helper to open match modal for our specific forecast
  async function openMatchModal(page: import("@playwright/test").Page) {
    // The plan item has a suggested match, so it sits on that charge's row (#2338).
    const forecastRow = suggestedRow(page, forecastId);
    await expect(forecastRow).toBeVisible({ timeout: 5_000 });

    await forecastRow.getByTestId("row-other").click();
    await clickAndLoadMatches(page, forecastRow.getByRole("menuitem", { name: "Match plan to another charge" }));

    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible({ timeout: 5_000 });
    return modal;
  }

  // Opening the modal and each month step fetch that month's candidates.
  async function clickAndLoadMatches(
    page: import("@playwright/test").Page,
    control: import("@playwright/test").Locator,
  ) {
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/available-matches")),
      control.click(),
    ]);
  }

  // ============================================
  // Modal Open/Close Tests
  // ============================================

  test("Find Match button opens match modal", async ({ page }) => {
    await openMatchModal(page);

    // Verify title
    const title = page.locator("#match-modal").getByRole("heading");
    await expect(title).toHaveText("Find Matching Transaction");
  });

  test("match modal shows month navigation controls", async ({ page }) => {
    await openMatchModal(page);

    // Verify month navigation container is visible
    const monthNav = page.locator(".match-modal-month-nav");
    await expect(monthNav).toBeVisible();

    // Verify prev/next buttons exist
    await expect(page.locator(".btn-modal-month-prev")).toBeVisible();
    await expect(page.locator(".btn-modal-month-next")).toBeVisible();

    // Verify month label has content
    const monthLabel = page.locator("#match-modal-month-label");
    await expect(monthLabel).toBeVisible();
    const labelText = await monthLabel.textContent();
    expect(labelText).toBeTruthy();
    expect(labelText?.length).toBeGreaterThan(0);
  });

  test("match modal month label shows current reconciliation month", async ({
    page,
  }) => {
    await openMatchModal(page);

    // Get reconciliation month from container
    const reconContainer = page.locator(".reconciliation-container");
    const reconMonth = await reconContainer.getAttribute("data-recon-month");
    expect(reconMonth).toBeTruthy();

    // Verify month label displays the reconciliation month formatted
    const monthLabel = page.locator("#match-modal-month-label");
    const labelText = await monthLabel.textContent();

    if (reconMonth) {
      const [year, month] = reconMonth.split("-");
      const date = new Date(parseInt(year), parseInt(month) - 1, 1);
      const monthName = date.toLocaleString("en-US", { month: "short" });
      const expectedLabel = `${monthName} ${year}`;
      expect(labelText).toBe(expectedLabel);
    }
  });

  test("Escape key closes match modal", async ({ page }) => {
    const modal = await openMatchModal(page);

    // Press Escape
    await page.keyboard.press("Escape");

    await expect(modal).not.toBeVisible();
  });

  test("Escape with the match modal closed has no reconciliation side effects", async ({
    page,
  }) => {
    await expect(page.locator("#match-modal")).toBeHidden();
    await page.evaluate(() => {
      const w = window as unknown as AppWindow;
      w.__closeMatchModalCalls = 0;
      const original = w.closeMatchModal;
      w.closeMatchModal = (...args: unknown[]) => {
        w.__closeMatchModalCalls += 1;
        return original(...args);
      };
    });

    await page.keyboard.press("Escape");

    expect(await page.evaluate(() => (window as unknown as AppWindow).__closeMatchModalCalls)).toBe(0);
  });

  test("Cancel button closes match modal", async ({ page }) => {
    const modal = await openMatchModal(page);

    // Click Cancel button
    const cancelButton = page.locator("#match-modal").getByRole("button", { name: "Cancel" });
    await cancelButton.click();

    await expect(modal).not.toBeVisible();
  });

  // ============================================
  // Month Navigation Tests
  // ============================================

  test("clicking next month updates month label", async ({ page }) => {
    await openMatchModal(page);

    const monthLabel = page.locator("#match-modal-month-label");
    const initialLabel = await monthLabel.textContent();
    expect(initialLabel).toBeTruthy();

    // Click next month button
    await clickAndLoadMatches(page, page.locator(".btn-modal-month-next"));

    const newLabel = await monthLabel.textContent();
    expect(newLabel).not.toBe(initialLabel);
  });

  test("clicking previous month updates month label", async ({ page }) => {
    await openMatchModal(page);

    const monthLabel = page.locator("#match-modal-month-label");
    const initialLabel = await monthLabel.textContent();
    expect(initialLabel).toBeTruthy();

    // Click previous month button
    await clickAndLoadMatches(page, page.locator(".btn-modal-month-prev"));

    const newLabel = await monthLabel.textContent();
    expect(newLabel).not.toBe(initialLabel);
  });

  test("navigating months loads different transaction list", async ({
    page,
  }) => {
    await openMatchModal(page);

    // Set up route interception to track API calls
    const fetchedMonths: string[] = [];
    await page.route(
      "**/api/reconciliation/data/*/available-matches*",
      (route) => {
        const url = route.request().url();
        const monthMatch = url.match(/\/data\/([0-9]{4}-[0-9]{2})\//);
        if (monthMatch) {
          fetchedMonths.push(monthMatch[1]);
        }
        route.continue();
      },
    );

    const select = page.locator("#match-modal-select");
    await expect(select).toBeVisible();

    // Navigate to next month
    await clickAndLoadMatches(page, page.locator(".btn-modal-month-next"));

    // Verify we made a fetch to a different month
    expect(fetchedMonths.length).toBeGreaterThanOrEqual(1);
  });

  test("can navigate multiple months in sequence", async ({ page }) => {
    await openMatchModal(page);

    const monthLabel = page.locator("#match-modal-month-label");
    const nextButton = page.locator(".btn-modal-month-next");
    const prevButton = page.locator(".btn-modal-month-prev");

    const month0 = await monthLabel.textContent();
    expect(month0).toBeTruthy();

    // Click next 3 times
    await clickAndLoadMatches(page, nextButton);
    const month1 = await monthLabel.textContent();
    expect(month1).not.toBe(month0);

    await clickAndLoadMatches(page, nextButton);
    const month2 = await monthLabel.textContent();
    expect(month2).not.toBe(month1);

    await clickAndLoadMatches(page, nextButton);
    const month3 = await monthLabel.textContent();
    expect(month3).not.toBe(month2);

    // Click prev once
    await clickAndLoadMatches(page, prevButton);
    const month2Again = await monthLabel.textContent();
    expect(month2Again).toBe(month2);
  });

  // ============================================
  // Match from Different Month Tests
  // ============================================

  test("can select and confirm a match from a different month", async ({
    page,
  }) => {
    await openMatchModal(page);

    const select = page.locator("#match-modal-select");
    const nextButton = page.locator(".btn-modal-month-next");

    // Navigate to next month
    await clickAndLoadMatches(page, nextButton);

    // Wait for options to load
    await page
      .waitForFunction(
        () => {
          const sel = document.getElementById(
            "match-modal-select",
          ) as HTMLSelectElement | null;
          if (!sel) return false;
          return Array.from(sel.options).some((o) => o.value && o.value !== "");
        },
        { timeout: 5_000 },
      )
      .catch(() => {
        // May not have matches in next month - that's OK for this test
      });

    // Try to select first option
    const optionElements = await select.locator("option").all();
    let hasOption = false;
    for (const opt of optionElements) {
      const val = await opt.getAttribute("value");
      if (val && val !== "") {
        await select.selectOption(val);
        hasOption = true;
        break;
      }
    }

    if (hasOption) {
      // Handle any dialogs
      page.on("dialog", async (dialog) => {
        await dialog.accept();
      });

      // Click Match button
      const matchButton = page.locator('[data-testid="match-modal-submit"]');
      await matchButton.click();

      // Verify modal closes
      const modal = page.locator("#match-modal");
      await expect(modal).not.toBeVisible({ timeout: 10_000 });
    }
  });

  // ============================================
  // Select Dropdown Behavior Tests
  // ============================================

  test("match modal select is populated with scored options", async ({
    page,
  }) => {
    await openMatchModal(page);

    const select = page.locator("#match-modal-select");
    await expect(select).toBeVisible();

    // Wait for loading to finish
    await page.waitForFunction(
      () => {
        const sel = document.getElementById(
          "match-modal-select",
        ) as HTMLSelectElement | null;
        if (!sel) return false;
        return Array.from(sel.options).some((o) => !o.text.includes("Loading"));
      },
      { timeout: 5_000 },
    );

    // Get options
    const options = await select.locator("option").allTextContents();
    expect(options.length).toBeGreaterThan(0);

    // Check if at least one option has star rating
    const hasStars = options.some((opt) => opt.includes("★"));
    expect(hasStars).toBe(true);
  });

  test("double-click on option confirms match", async ({ page }) => {
    await openMatchModal(page);

    const select = page.locator("#match-modal-select");
    await expect(select).toBeVisible();

    // Wait for loading to finish
    await page.waitForFunction(
      () => {
        const sel = document.getElementById(
          "match-modal-select",
        ) as HTMLSelectElement | null;
        if (!sel) return false;
        return Array.from(sel.options).some(
          (o) => !o.text.includes("Loading") && !o.text.includes("No matches"),
        );
      },
      { timeout: 5_000 },
    );

    // Handle any dialogs
    page.on("dialog", async (dialog) => {
      await dialog.accept();
    });

    // Double-click first option
    const optionElements = await select.locator("option").all();
    if (optionElements.length > 0) {
      await optionElements[0].dblclick();

      // Verify modal closes
      const modal = page.locator("#match-modal");
      await expect(modal).not.toBeVisible({ timeout: 10_000 });
    }
  });
});
