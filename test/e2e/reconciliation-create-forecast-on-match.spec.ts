import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
} from "./helpers/test-data";
import { chooseOther } from "./helpers/needs-review";

/**
 * #369: rows that show an existing match offer Create Forecast;
 * the new forecast takes the transaction's match and the old forecast is missed again.
 */

test.describe("Reconciliation - Create Forecast on matched rows", () => {
  const CURRENT_MONTH = getCurrentMonth();
  // Widens the in-place refresh window so a confirmation racing it fails every run, not sometimes.
  const SECTION_REFRESH_DELAY_MS = 300;
  const forecastIds: number[] = [];

  test.afterEach(async ({ page }) => {
    for (const id of forecastIds) {
      await deleteForecast(page, id);
    }
    forecastIds.length = 0;
  });

  async function seed(page: Page, label: string) {
    const stamp = `${label}-${Date.now()}`;
    const category = `E2E-CFM-${stamp}`;
    const description = `Green Chef ${stamp}`;
    await createCategory(page, category);
    const oldForecast = await createForecast(page, {
      category,
      amount: -75,
      frequency: "once",
      target_month: CURRENT_MONTH,
      notes: `eBay ${stamp}`,
    });
    forecastIds.push(oldForecast.id);
    const transaction = await createTransaction(page, {
      date: `${CURRENT_MONTH}-05`,
      description,
      amount: -75,
      category,
    });
    return { category, description, oldForecast, transaction, stamp };
  }

  async function submitForecastModal(page: Page, notes: string) {
    const modal = page.locator("#forecast-modal");
    await expect(modal).toBeVisible();
    await modal.locator("#forecast-notes").fill(notes);
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/forecast/items") &&
          r.request().method() === "POST",
      ),
      modal.locator('button[type="submit"]').click(),
    ]);
    const body = await response.json();
    forecastIds.push(body.data.item.id);
    expect(body.data.matched).toBe(true);
    // #489: the modal closes on save; the confirmation follows the reload.
    await expect(modal).toBeHidden({ timeout: 5_000 });
    const notice = page.getByTestId("forecast-created-notice");
    await expect(notice).toBeVisible({ timeout: 5_000 });
    const message = (await notice.textContent()) ?? "";
    return { id: body.data.item.id as number, message };
  }

  async function reconciliation(page: Page) {
    const res = await page.request.get(
      `/api/reconciliation/data/${CURRENT_MONTH}`,
    );
    return (await res.json()).data;
  }

  test("matched pair row moves the match to a new forecast in one step", async ({
    page,
  }) => {
    const { category, description, oldForecast, transaction, stamp } =
      await seed(page, "pair");
    await createMatch(page, {
      forecastItemId: oldForecast.id,
      transactionId: transaction.id,
    });
    await page.goto(`/days?month=${CURRENT_MONTH}&tab=categories`);
    await page.waitForLoadState("networkidle");

    // Hold the in-place section refresh so the save's confirmation cannot race it (#696).
    await page.route("**/api/category-view/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, SECTION_REFRESH_DELAY_MS));
      await route.continue();
    });

    const categoryRow = page
      .locator('[data-testid="category-view"] [data-testid="category-row"]')
      .filter({ hasText: category });
    await categoryRow.getByTestId("category-toggle").click();
    const id = await categoryRow.getAttribute("data-category-id");
    const detail = page.locator(
      `[data-testid="category-detail"][data-category-id="${id}"]`,
    );
    const pairRow = detail
      .locator('[data-status="matched"]')
      .filter({ hasText: description });
    const createButton = pairRow.locator(
      '[data-testid="create-forecast-from-match"]',
    );
    await expect(createButton).toBeVisible();
    await expect(createButton).toHaveAttribute("aria-label", "Create plan item");
    await createButton.click();

    await expect(page.locator("#forecast-notes")).toHaveValue(description);
    const sectionRefresh = page.waitForResponse(
      (resp) =>
        resp.url().includes("/api/category-view/") &&
        resp.request().method() === "GET",
    );
    const { id: newForecastId, message } = await submitForecastModal(
      page,
      `Green Chef monthly ${stamp}`,
    );
    expect(message).toBe(
      `Matched to Green Chef monthly ${stamp}; eBay ${stamp} is now unmatched.`,
    );

    // The in-place section refresh follows the confirmation, so it must not take it with it.
    await sectionRefresh;
    await expect(page.getByTestId("forecast-created-notice")).toContainText(
      `eBay ${stamp} is now unmatched`,
    );

    const recon = await reconciliation(page);
    const forecastFor = (id: number) =>
      recon.forecast_items.find(
        (f: { forecast_id: number }) => f.forecast_id === id,
      );
    expect(forecastFor(newForecastId).transaction_id).toBe(transaction.id);
    expect(forecastFor(oldForecast.id).is_matched).toBe(false);

    // Categories re-renders in place, so the old forecast shows as open again.
    await expect(
      detail.locator('[data-status="open"]').filter({ hasText: `eBay ${stamp}` }),
    ).toBeVisible({ timeout: 10_000 });
  });

  test("a failed match shows the server's error, not success (#375)", async ({
    page,
  }) => {
    const { description } = await seed(page, "fail");
    await page.route("**/api/forecast/items", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              success: false,
              error: {
                message:
                  "couldn't match it to the transaction (database is locked), so nothing was saved",
                code: "INTERNAL_ERROR",
              },
            }),
          })
        : route.continue(),
    );
    await page.goto(`/days?month=${CURRENT_MONTH}&tab=review`);
    await page.waitForLoadState("networkidle");

    await chooseOther(page.locator(".unmatched-transaction-row").filter({ hasText: description }), "Create plan item");
    const modal = page.locator("#forecast-modal");
    await modal.locator('button[type="submit"]').click();

    const errorEl = modal.locator("#forecast-error");
    await expect(errorEl).toHaveClass(/alert-error/);
    await expect(errorEl).toHaveAttribute("role", "alert");
    await expect(errorEl).toHaveText(
      "Couldn't create plan item: couldn't match it to the transaction (database is locked), so nothing was saved",
    );
    await expect(modal).toBeVisible();
  });

  test("row actions have no inline handlers", async ({ page }) => {
    const { oldForecast, transaction } = await seed(page, "inline");
    await createMatch(page, {
      forecastItemId: oldForecast.id,
      transactionId: transaction.id,
    });
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    await page.waitForLoadState("networkidle");

    const inline = await page
      .locator(
        '[data-testid="category-view"] [data-status="matched"] button[onclick], .txn-row-actions button[onclick], [data-action="create-forecast"][onclick]',
      )
      .count();
    expect(inline).toBe(0);
  });
});
