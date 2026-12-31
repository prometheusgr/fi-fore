import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import {
  createCategory,
  createForecast,
  createMatch,
  createTransaction,
  deleteForecast,
  deleteMatch,
  getCurrentMonth,
} from "./helpers/test-data";

/**
 * #399: Categories section follow-ups - the match control ranks against the
 * item's own amount, the Missed status shows once, the total row uses the
 * same status cell, and the controller does not double-post or swallow a
 * reload after a cancelled modal.
 */

const MONTH = getCurrentMonth();
const VIEW = '[data-testid="category-view"]';

test.describe("Category view - follow-ups", () => {
  const forecastIds: number[] = [];

  test.afterEach(async ({ page }) => {
    const res = await page.request.get(`/api/reconciliation/data/${MONTH}`);
    const { forecast_items } = (await res.json()).data;
    for (const f of forecast_items) {
      if (forecastIds.includes(f.forecast_id) && f.match_id) {
        await deleteMatch(page, f.match_id);
      }
    }
    for (const id of forecastIds) await deleteForecast(page, id);
    forecastIds.length = 0;
  });

  /** One category with a plan matched to a charge and an open charge. */
  async function seed(page: Page, label: string) {
    const category = `E2E-CVF-${label}-${Date.now()}`;
    await createCategory(page, category);
    const planned = await createForecast(page, {
      category,
      amount: -100,
      frequency: "once",
      target_month: MONTH,
      notes: `Plan ${category}`,
    });
    forecastIds.push(planned.id);
    const matched = await createTransaction(page, {
      date: `${MONTH}-03`,
      description: `Matched ${category}`,
      amount: -90,
      category,
    });
    const open = await createTransaction(page, {
      date: `${MONTH}-04`,
      description: `Open ${category}`,
      amount: -25,
      category,
    });
    await createMatch(page, {
      forecastItemId: planned.id,
      transactionId: matched.id,
    });
    return { category, planned, matched, open };
  }

  function row(page: Page, category: string) {
    return page
      .locator(`${VIEW} [data-testid="category-row"]`)
      .filter({ hasText: category });
  }

  async function detail(page: Page, category: string) {
    const id = await row(page, category).getAttribute("data-category-id");
    return page.locator(
      `${VIEW} [data-testid="category-detail"][data-category-id="${id}"]`,
    );
  }

  async function openDays(page: Page) {
    await page.goto(`/days?month=${MONTH}&tab=categories`);
    await page.waitForLoadState("networkidle");
    // Marks the page so a full #main swap (instead of an in-place re-render) is detectable.
    await page.evaluate(() =>
      document.querySelector('[data-controller="days-tabs"]')?.setAttribute("data-e2e-marker", "kept"),
    );
  }

  test("the match control carries the transaction's own amount and description", async ({
    page,
  }) => {
    const { category } = await seed(page, "source");
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();

    const control = (await detail(page, category))
      .locator('[data-status="open"] .manual-match-container')
      .first();
    await expect(control).toHaveAttribute("data-source-amount", "-25");
    await expect(control).toHaveAttribute(
      "data-source-desc",
      `Open ${category}`,
    );
  });

  test("a missed forecast line shows the Missed status once", async ({
    page,
  }) => {
    const { category } = await seed(page, "chip");
    // A second, unmatched plan is a missed forecast in the Categories section.
    const missed = await createForecast(page, {
      category,
      amount: -70,
      frequency: "once",
      target_month: MONTH,
      notes: `Missed ${category}`,
    });
    forecastIds.push(missed.id);
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();

    const items = await detail(page, category);
    const missedItem = items.locator(
      '[data-status="open"]:has(.category-chip:text-is("Missed"))',
    );
    await expect(missedItem).toHaveCount(1);
    await expect(missedItem.locator(".missed-forecast-badge")).toHaveCount(0);
    await expect(
      missedItem.locator(".btn-show-match-options-icon"),
    ).toHaveCount(1);
  });

  test("a double click on Mark reviewed sends one request", async ({
    page,
  }) => {
    const { category } = await seed(page, "double");
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();

    let posts = 0;
    page.on("request", (request) => {
      if (
        request.url().endsWith("/api/reconciliation/data/bulk-mark-reviewed") &&
        request.method() === "POST"
      ) {
        posts += 1;
      }
    });

    const button = (await detail(page, category)).locator(
      '[data-status="open"] [data-action="category-mark-reviewed"]',
    );
    await button.dblclick();

    await expect(row(page, category).getByTestId("category-open")).toHaveText(
      "✓ Reviewed",
    );
    expect(posts).toBe(1);
  });

  test("cancelling the match modal does not swallow the next reload", async ({
    page,
  }) => {
    const { category } = await seed(page, "cancel");
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();

    await (await detail(page, category))
      .locator('[data-status="open"] [data-action="open-match-modal"]')
      .click();
    const modal = page.locator("#match-modal");
    await expect(modal).toBeVisible();
    await page.locator("#match-modal").getByRole("button", { name: "Cancel" }).click();
    await expect(modal).toBeHidden();

    await page.evaluate(() =>
      (window as unknown as AppWindow).ReconciliationController.reloadView(),
    );
    await expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(0);
  });
});

test.describe("Category view - notes row forecast link (#1229)", () => {
  test("View/Edit opens the month's plan items in the same window", async ({ page }) => {
    const category = `E2E-1229-${Date.now()}`;
    await createCategory(page, category);
    const planned = await createForecast(page, {
      category,
      amount: -100,
      frequency: "once",
      target_month: MONTH,
    });
    await createTransaction(page, {
      date: `${MONTH}-03`,
      description: `Seed ${category}`,
      amount: -10,
      category,
    });
    try {
      await page.goto(`/days?month=${MONTH}&tab=categories`);
      await page.waitForLoadState("networkidle");
      await page
        .locator(`${VIEW} [data-testid="category-row"]`)
        .filter({ hasText: category })
        .getByTestId("category-toggle")
        .click();
      await page.getByText("Click to add notes...").first().click();
      const link = page.getByRole("link", { name: "View/Edit" });
      await expect(link).toBeVisible();
      const response = page.waitForResponse((r) => r.url().includes("/api/forecasts?"));
      await link.click();
      expect((await response).status()).toBe(200);
      await expect(page).toHaveURL(/\/api\/forecasts\?applies=.*category=/);
    } finally {
      await deleteForecast(page, planned.id);
    }
  });
});
