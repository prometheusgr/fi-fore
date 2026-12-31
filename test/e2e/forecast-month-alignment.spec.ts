import { test, expect } from "./fixtures";
import { createTransaction } from "./helpers/test-data";

/**
 * Playwright test for forecast month alignment after cross-month matching.
 *
 * Scenario: A January forecast is matched to a December transaction.
 * After matching, the forecast must NOT still appear in January's unmatched list.
 *
 * This test creates its own isolated data via API + direct DB insert,
 * performs the match through the UI, and verifies the result both
 * visually and via the reconciliation data API.
 */

const JANUARY = "2026-01";
const DECEMBER = "2025-12";
// January has ended, so its missed plan item leaves the review count and Days opens on Cash (#2677): ask for the tab.
const JANUARY_REVIEW = `/days?month=${JANUARY}&tab=review`;
const UNIQUE_CATEGORY = `E2E-Alignment-${Date.now()}`;

test.describe("Forecast month alignment after cross-month match", () => {
  test.setTimeout(60_000);
  let forecastId: number;
  let transactionId: number;

  test.beforeEach(async ({ page }) => {
    // --- Set up test data ------------------------------------------------

    // 1. Ensure the category exists
    await page.request.post("/api/transactions/categories", {
      data: { name: UNIQUE_CATEGORY },
    });

    // 2. Create a yearly forecast for January
    const fcRes = await page.request.post("/api/forecast/items", {
      data: {
        category: UNIQUE_CATEGORY,
        amount: -49.99,
        frequency: "yearly",
        target_month: JANUARY,
        notes: "E2E alignment test forecast",
      },
    });
    expect(fcRes.ok()).toBeTruthy();
    const fcBody = await fcRes.json();
    forecastId = fcBody.data.item.id;

    // 3. A December transaction for the same charge
    transactionId = (
      await createTransaction(page, {
        date: "2025-12-15",
        description: `${UNIQUE_CATEGORY} payment`,
        amount: -49.99,
        category: UNIQUE_CATEGORY,
      })
    ).id;
  });

  test.afterEach(async ({ page }) => {
    // Clean up: remove the match and forecast we created
    // First, try to delete any match involving our forecast
    const janDataRes = await page.request.get(
      `/api/reconciliation/data/${JANUARY}`,
    );
    if (janDataRes.ok()) {
      const janData = await janDataRes.json();
      const matchedItem = (janData?.data?.forecast_items ?? []).find(
        (f: { forecast_id: number }) => f.forecast_id === forecastId,
      );
      if (matchedItem?.match_id) {
        await page.request.delete(
          `/api/reconciliation/data/match/${matchedItem.match_id}`,
        );
      }
    }

    // Also check December in case the match landed there
    const decDataRes = await page.request.get(
      `/api/reconciliation/data/${DECEMBER}`,
    );
    if (decDataRes.ok()) {
      const decData = await decDataRes.json();
      const matchedItem = (decData?.data?.forecast_items ?? []).find(
        (f: { forecast_id: number }) => f.forecast_id === forecastId,
      );
      if (matchedItem?.match_id) {
        await page.request.delete(
          `/api/reconciliation/data/match/${matchedItem.match_id}`,
        );
      }
    }

    // Delete the forecast
    if (forecastId) {
      await page.request.delete(`/api/forecast/items/${forecastId}`);
    }
  });

  test("matching a January forecast to a December transaction removes it from January unmatched list", async ({
    page,
  }) => {
    // ---- Step 1: Navigate to January reconciliation --------------------
    await page.goto(JANUARY_REVIEW);
    await page.waitForLoadState("networkidle");

    // ---- Step 2: Verify our forecast appears in January ----------------
    const needsReviewSection = page.locator(".needs-review-section");
    // Wait for the section to be present (it may take a moment to render)
    await expect(needsReviewSection).toBeVisible({ timeout: 10_000 });

    // Find the row for our specific forecast by category name
    const forecastRow = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecastId}"])`,
    );
    await expect(forecastRow).toBeVisible({ timeout: 5_000 });

    // ---- Step 3: Click "Find Match" on our forecast --------------------
    const findMatchBtn = forecastRow.locator(".btn-find-match");

    // Wait for the available-matches API call that openMatchModal triggers
    const [modalResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes("/available-matches"), {
        timeout: 10_000,
      }),
      findMatchBtn.click(),
    ]);
    expect(modalResponse.ok()).toBeTruthy();

    // Modal should open
    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible({ timeout: 5_000 });

    // ---- Step 4: Navigate to December in the modal ---------------------
    const prevBtn = page.locator(".btn-modal-month-prev");

    // Wait for the available-matches API call when navigating months
    const [navResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes("/available-matches"), {
        timeout: 10_000,
      }),
      prevBtn.click(),
    ]);
    expect(navResponse.ok()).toBeTruthy();

    // Wait for the month label to update to December
    const monthLabel = page.locator("#match-modal-month-label");
    await expect(monthLabel).toContainText("Dec", { timeout: 5_000 });

    // Wait for the select to be repopulated
    const selectEl = page.locator("#match-modal-select");
    await expect(selectEl).toBeVisible();

    // Wait until the select has real options (not just "Loading...")
    await page.waitForFunction(() => {
      const sel = document.getElementById(
        "match-modal-select",
      ) as HTMLSelectElement | null;
      if (!sel) return false;
      const opts = Array.from(sel.options);
      return opts.some((o) => o.value && o.value !== "");
    });

    // ---- Step 5: Select our December transaction -----------------------
    // Find the option whose value matches our transaction id
    const options = await selectEl.locator("option").all();
    let selectedValue: string | null = null;

    for (const opt of options) {
      const val = await opt.getAttribute("value");
      if (val === String(transactionId)) {
        selectedValue = val;
        break;
      }
    }

    // If we can't find the exact transaction, pick the first real option
    if (!selectedValue) {
      for (const opt of options) {
        const val = await opt.getAttribute("value");
        if (val && val !== "") {
          selectedValue = val;
          break;
        }
      }
    }

    expect(selectedValue).toBeTruthy();
    await selectEl.selectOption(selectedValue!);

    // ---- Step 6: Answer the alignment step inside the dialog (#1546) -----
    const confirmBtn = page.getByTestId("match-modal-submit");
    const matchPosted = page.waitForResponse(
      (r) => r.url().endsWith("/api/reconciliation/data/match") && r.request().method() === "POST",
    );
    await confirmBtn.click();
    await modal.getByLabel(/Move this plan item/).check();
    await confirmBtn.click();

    // Wait for the modal to close and the page to refresh via HTMX
    await expect(modal).not.toBeVisible({ timeout: 10_000 });

    // Wait for the HTMX swap to complete (the page reloads via HTMX after matching)
    await page.waitForLoadState("networkidle");
    await matchPosted;

    // ---- Step 7: Verify the forecast is gone from January's unmatched --
    // Reload to get completely fresh state (avoid stale DOM)
    await page.goto(JANUARY_REVIEW);
    await page.waitForLoadState("networkidle");

    // Our forecast should NOT appear in the unmatched section anymore
    const unmatchedAfter = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecastId}"])`,
    );
    await expect(unmatchedAfter).toHaveCount(0, { timeout: 5_000 });

    // ---- Step 8: Verify via API that the data is correct ---------------
    const apiRes = await page.request.get(
      `/api/reconciliation/data/${JANUARY}`,
    );
    expect(apiRes.ok()).toBeTruthy();
    const apiData = await apiRes.json();

    // The forecast should NOT be in the unmatched_forecasts list
    const unmatchedForecasts = apiData?.data?.unmatched_forecasts ?? [];
    const stillUnmatched = unmatchedForecasts.find(
      (f: { forecast_id: number }) => f.forecast_id === forecastId,
    );
    expect(stillUnmatched).toBeUndefined();
  });

  test("declining alignment update still removes forecast from January unmatched list", async ({
    page,
  }) => {
    // When the user declines the alignment prompt (says "No"), the forecast
    // target_month stays as January but the match is stored with
    // forecastMonth=January. The forecast should still disappear from the
    // unmatched list because a match now exists for it in January.

    // Navigate to January
    await page.goto(JANUARY_REVIEW);
    await page.waitForLoadState("networkidle");

    // Verify our forecast appears
    const forecastRow = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecastId}"])`,
    );
    await expect(forecastRow).toBeVisible({ timeout: 5_000 });

    // Click "Find Match"
    const findMatchBtn = forecastRow.locator(".btn-find-match");
    const [modalResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes("/available-matches"), {
        timeout: 10_000,
      }),
      findMatchBtn.click(),
    ]);
    expect(modalResponse.ok()).toBeTruthy();

    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible({ timeout: 5_000 });

    // Navigate to December
    const prevBtn = page.locator(".btn-modal-month-prev");
    const [navResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes("/available-matches"), {
        timeout: 10_000,
      }),
      prevBtn.click(),
    ]);
    expect(navResponse.ok()).toBeTruthy();
    await expect(page.locator("#match-modal-month-label")).toContainText(
      "Dec",
      { timeout: 5_000 },
    );

    // Wait for options to populate
    const selectEl = page.locator("#match-modal-select");
    await page.waitForFunction(() => {
      const sel = document.getElementById(
        "match-modal-select",
      ) as HTMLSelectElement | null;
      if (!sel) return false;
      return Array.from(sel.options).some((o) => o.value && o.value !== "");
    });

    // Select the first available transaction
    const options = await selectEl.locator("option").all();
    let selectedValue: string | null = null;
    for (const opt of options) {
      const val = await opt.getAttribute("value");
      if (val && val !== "") {
        selectedValue = val;
        break;
      }
    }
    expect(selectedValue).toBeTruthy();
    await selectEl.selectOption(selectedValue!);

    // DECLINE the alignment step: leave the box clear — the "No" path
    const confirmBtn = page.getByTestId("match-modal-submit");
    await confirmBtn.click();
    await expect(modal.getByTestId("match-modal-alignment")).toBeVisible();
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/reconciliation/data/match") && r.request().method() === "POST"),
      confirmBtn.click(),
    ]);
    await page.waitForLoadState("networkidle");

    // Reload January view
    await page.goto(JANUARY_REVIEW);
    await page.waitForLoadState("networkidle");

    // The forecast must NOT appear in unmatched section even though
    // the user declined the month update
    const unmatchedAfter = page.locator(
      `.unmatched-forecast-row:has(input[data-forecast-id="${forecastId}"])`,
    );
    await expect(unmatchedAfter).toHaveCount(0, { timeout: 5_000 });
  });

  test("API-level: accepting alignment update removes forecast from unmatched", async ({
    page,
  }) => {
    // Verify forecast appears in January unmatched list before matching
    const beforeRes = await page.request.get(
      `/api/reconciliation/data/${JANUARY}`,
    );
    expect(beforeRes.ok()).toBeTruthy();
    const beforeData = await beforeRes.json();
    const unmatchedBefore = beforeData?.data?.unmatched_forecasts ?? [];
    const inUnmatched = unmatchedBefore.find(
      (f: { forecast_id: number }) => f.forecast_id === forecastId,
    );
    expect(inUnmatched).toBeDefined();

    // Create the match via API with updateForecastMonth=true (user accepted)
    const matchRes = await page.request.post("/api/reconciliation/data/match", {
      data: {
        forecastItemId: forecastId,
        transactionId: transactionId,
        notes: "E2E API alignment test - accept",
        updateForecastMonth: true,
        forecastMonth: JANUARY,
      },
    });
    expect(matchRes.ok()).toBeTruthy();

    // Forecast must not be unmatched in January anymore
    const afterRes = await page.request.get(
      `/api/reconciliation/data/${JANUARY}`,
    );
    expect(afterRes.ok()).toBeTruthy();
    const afterData = await afterRes.json();
    const unmatchedAfter = afterData?.data?.unmatched_forecasts ?? [];
    const stillUnmatched = unmatchedAfter.find(
      (f: { forecast_id: number }) => f.forecast_id === forecastId,
    );
    expect(stillUnmatched).toBeUndefined();
  });

  test("API-level: declining alignment update still removes forecast from unmatched", async ({
    page,
  }) => {
    // This is the key bug scenario: user matches January forecast to
    // December transaction but declines the month update.
    // The match should still remove the forecast from January's unmatched list.

    // Verify forecast appears in January unmatched list before matching
    const beforeRes = await page.request.get(
      `/api/reconciliation/data/${JANUARY}`,
    );
    expect(beforeRes.ok()).toBeTruthy();
    const beforeData = await beforeRes.json();
    const unmatchedBefore = beforeData?.data?.unmatched_forecasts ?? [];
    const inUnmatched = unmatchedBefore.find(
      (f: { forecast_id: number }) => f.forecast_id === forecastId,
    );
    expect(inUnmatched).toBeDefined();

    // Create the match via API with updateForecastMonth=false (user declined)
    const matchRes = await page.request.post("/api/reconciliation/data/match", {
      data: {
        forecastItemId: forecastId,
        transactionId: transactionId,
        notes: "E2E API alignment test - decline",
        updateForecastMonth: false,
        forecastMonth: JANUARY,
      },
    });
    expect(matchRes.ok()).toBeTruthy();

    // Forecast must NOT be unmatched in January even though user declined
    const afterRes = await page.request.get(
      `/api/reconciliation/data/${JANUARY}`,
    );
    expect(afterRes.ok()).toBeTruthy();
    const afterData = await afterRes.json();
    const unmatchedAfter = afterData?.data?.unmatched_forecasts ?? [];
    const stillUnmatched = unmatchedAfter.find(
      (f: { forecast_id: number }) => f.forecast_id === forecastId,
    );
    expect(stillUnmatched).toBeUndefined();
  });
});
