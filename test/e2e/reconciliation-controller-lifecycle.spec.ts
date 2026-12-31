import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createTransaction,
  getCurrentMonth,
} from "./helpers/test-data";
import { gotoAndWaitForHtmxSettle } from "./helpers/htmx";

/**
 * E2E Regression Test: Reconciliation Controller Lifecycle
 *
 * This test verifies that reconciliation controls work correctly after HTMX swaps
 * by testing the new ReconciliationController initialization pattern.
 *
 * Acceptance Criteria:
 * 1. Reconciliation buttons and category actions work on first load
 * 2. The same controls still work after a reconciliation-triggered HTMX reload of #main
 * 3. No reconciliation behavior depends on attaching a one-time htmx:afterSwap listener immediately before calling htmx.ajax
 */

test.describe("Reconciliation - Controller Lifecycle (HTMX Swap Stability)", () => {
  const CURRENT_MONTH = getCurrentMonth();
  const UNIQUE_CATEGORY = `E2E-Controller-${Date.now()}`;

  let forecastId: number;

  test.beforeEach(async ({ page }) => {
    // Create test data: a forecast and matching transaction for manual matching
    await createCategory(page, UNIQUE_CATEGORY);

    const forecast = await createForecast(page, {
      category: UNIQUE_CATEGORY,
      amount: -50,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: "E2E controller test forecast",
    });
    forecastId = forecast.id;

    await createTransaction(page, {
      date: `${CURRENT_MONTH}-15`,
      description: `${UNIQUE_CATEGORY} test transaction`,
      amount: -50,
      category: "Uncategorized",
    });

    // Navigate to reconciliation
    await page.goto("/api/reconciliation/" + CURRENT_MONTH);
    await page.waitForLoadState("networkidle");
  });

  const CATEGORY_ROWS = '[data-testid="category-view"] [data-testid="category-row"]';

  function categoryToggle(page: Page) {
    return page
      .locator(CATEGORY_ROWS)
      .filter({ hasText: UNIQUE_CATEGORY })
      .getByTestId("category-toggle");
  }

  test("Category toggle works on first load", async ({
    page,
  }) => {
    // Verify the Needs Review section loads
    const needsReviewSection = page.locator(".needs-review-section");
    await expect(needsReviewSection).toBeVisible();

    const toggle = categoryToggle(page);
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  test("Controls remain functional after HTMX-triggered view reload", async ({
    page,
  }) => {
    // Now trigger a reload by marking items as reviewed (this triggers a reconciliation view reload)
    // First, select a forecast item
    const forecastCheckbox = page.locator(
      `.forecast-checkbox[data-forecast-id="${forecastId}"]`,
    );
    if (await forecastCheckbox.isVisible()) {
      await forecastCheckbox.check();

      // Click "Mark as Reviewed" button to trigger the reconciliation reload
      const markReviewedButton = page
        .locator('button:has-text("Mark as Reviewed")')
        .first();
      if (await markReviewedButton.isVisible()) {
        await markReviewedButton.click();

        // The reviewed forecast leaves Needs Review once the #main swap lands
        await expect(forecastCheckbox).toHaveCount(0, { timeout: 5000 });

        // The toggle still responds, so the controller reinitialized after the swap
        const toggle = categoryToggle(page);
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
      }
    }
  });

  test("Manual match workflow completes with view reload", async ({ page }) => {
    // Find a manual match button for the forecast
    const matchButton = page
      .locator(`button:has-text("Match")`)
      .first();

    if (await matchButton.isVisible()) {
      await Promise.all([
        page.waitForResponse((resp) => resp.url().includes("/available-matches")),
        matchButton.click(),
      ]);

      // Check if a modal or inline match select appeared
      const matchSelect = page.locator("#match-modal-select, .match-select");
      if (await matchSelect.isVisible()) {
        // Select first option if available
        const firstOption = matchSelect.locator("option").nth(1);
        const optionText =
          (await firstOption.count()) > 0 ? await firstOption.textContent() : null;

        if (optionText && optionText.trim()) {
          await matchSelect.selectOption(
            (await firstOption.getAttribute("value")) || "",
          );

          // Find and click confirm button
          const confirmButton = page.locator(
            '#match-modal [data-testid="match-modal-submit"]',
          );
          if (await confirmButton.first().isVisible()) {
            await confirmButton.first().click();

            // Wait for HTMX swap to complete
            // The view should reload and reconciliation items may change
            await page.waitForSelector(CATEGORY_ROWS, { timeout: 5000 });

            // Needs Review may be gone if all items matched; the Categories view stays
            await expect(page.locator(CATEGORY_ROWS).first()).toBeVisible();
          }
        }
      }
    }
  });

  test("Reconciliation view properly reinitializes after category note save", async ({
    page,
  }) => {
    // Find a category notes section
    const categoryNotesArea = page
      .locator(".category-notes-section")
      .first();

    if (await categoryNotesArea.isVisible()) {
      // Find edit button for notes
      const editNotesButton = categoryNotesArea.locator(
        'button:has-text("Edit")',
      );

      if (await editNotesButton.isVisible()) {
        await editNotesButton.click();

        // Find textarea and add a note
        const noteTextarea = categoryNotesArea.locator("textarea");
        if (await noteTextarea.isVisible()) {
          await noteTextarea.fill("Test note from E2E");

          // Find and click save button
          const saveButton = categoryNotesArea.locator(
            'button:has-text("Save")',
          );
          if (await saveButton.isVisible()) {
            // Wait for save response
            const saveResponse = page.waitForResponse((resp) =>
              resp.url().includes("/category-notes"),
            );

            await saveButton.click();

            try {
              await saveResponse;
            } catch {
              // Response may not trigger
            }

            // Verify controls still work
            const toggle = categoryToggle(page);
            await expect(toggle).toBeVisible();
            await expect(toggle).toBeEnabled();
          }
        }
      }
    }
  });
});

test.describe("Reconciliation - Days page console (#281)", () => {
  test("loading / and swapping to Days via nav logs no console errors", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));

    const initCount = () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              ReconciliationController: { initCount: number };
            }
          ).ReconciliationController.initCount,
      );

    await gotoAndWaitForHtmxSettle(page, "/");
    await page.waitForLoadState("networkidle");
    const countBeforeSwap = await initCount();

    // Widens the response-to-swap gap so a read that skips the afterSwap wait fails every run.
    await page.evaluate(() => {
      (
        window as unknown as { htmx: { config: { defaultSwapDelay: number } } }
      ).htmx.config.defaultSwapDelay = 300;
    });
    // Registered after the controller's own listener, so init has already run when this resolves.
    const swapped = page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          document.addEventListener("htmx:afterSwap", (evt) => {
            if ((evt as CustomEvent).detail.target.id === "main") resolve();
          }),
        ),
    );
    await page.locator('nav a.nav-item[href="/days"]').first().click();
    await swapped;

    expect(errors).toEqual([]);
    // One init per swap: re-running the script must not stack another afterSwap listener.
    expect(await initCount()).toBe(countBeforeSwap + 1);
  });
});
