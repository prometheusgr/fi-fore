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
  getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

/**
 * #388: the Categories section (docs/CATEGORY_VIEW_SPEC.md) — controller lifecycle,
 * in-place re-render after row actions, error state and the phone layout.
 */

const MONTH = getCurrentMonth();
const VIEW = '[data-testid="category-view"]';

test.describe("Category view - controller lifecycle", () => {
  const forecastIds: number[] = [];

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test.afterEach(async ({ page }) => {
    // Forecast ids get reused and deletes don't cascade, so orphan matches would leak into later specs.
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

  /** One category: a $100 plan matched to a $90 charge, plus an open $25 charge. */
  async function seed(page: Page, label: string) {
    const category = `E2E-CV-${label}-${Date.now()}`;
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

  // Categories is its own Days tab (#2336); Needs Review beside it lives on the Reconciliation page.
  async function openDays(page: Page, tab = "categories") {
    await page.goto(`/days?month=${MONTH}&tab=${tab}`);
    await page.waitForLoadState("networkidle");
    // Marks the page so a full #main swap (instead of an in-place re-render) is detectable.
    await page.evaluate(() =>
      document.querySelector('[data-controller="days-tabs"]')?.setAttribute("data-e2e-marker", "kept"),
    );
  }

  async function openReconciliation(page: Page) {
    await page.goto(`/api/reconciliation/${MONTH}`);
    await page.waitForLoadState("networkidle");
  }

  const mainNotSwapped = (page: Page) =>
    expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(1);

  function categoryViewResponse(page: Page) {
    return page.waitForResponse((r) => r.url().includes("/api/category-view/"));
  }

  test("Days shows one row per category with spent, plan, difference, charges and open", async ({
    page,
  }) => {
    const { category } = await seed(page, "row");
    await openDays(page);

    const r = row(page, category);
    await expect(r.getByTestId("category-spent")).toHaveText("$115.00");
    await expect(r.getByTestId("category-plan")).toHaveText("$100.00");
    await expect(r.getByTestId("category-difference")).toContainText("$15.00 over");
    await expect(r.getByTestId("category-charges")).toHaveText("2");
    await expect(r.getByTestId("category-open")).toHaveText("1 open");
    await expect(page.locator(`${VIEW} [data-testid="category-total"]`)).toBeVisible();
  });

  test("Reconciliation page mounts the same section", async ({ page }) => {
    const { category } = await seed(page, "recon");
    await page.goto(`/api/reconciliation/${MONTH}`);
    await page.waitForLoadState("networkidle");
    await expect(row(page, category).getByTestId("category-open")).toHaveText("1 open");
  });

  test("toggle expands by click and keyboard, with no inline handlers", async ({
    page,
  }) => {
    const { category } = await seed(page, "toggle");
    await openDays(page);

    const toggle = row(page, category).getByTestId("category-toggle");
    const items = await detail(page, category);
    await expect(items).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(items).toBeVisible();
    await expect(items.locator('[data-status="open"]')).toContainText(`Open ${category}`);
    await expect(items.locator('[data-status="matched"]')).toContainText(`Matched ${category}`);

    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(items).toBeHidden();

    const inline = await page
      .locator(`${VIEW} [data-testid="category-row"], ${VIEW} [data-testid="category-toggle"]`)
      .evaluateAll((els) =>
        els.filter((el) => [...el.attributes].some((a) => a.name.startsWith("on"))).length,
      );
    expect(inline).toBe(0);
  });

  test("mark reviewed re-renders only the Categories section and keeps it expanded", async ({
    page,
  }) => {
    const { category } = await seed(page, "review");
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();

    const items = await detail(page, category);
    const rerender = categoryViewResponse(page);
    await items
      .locator('[data-status="open"] [data-action="category-mark-reviewed"]')
      .click();
    await rerender;

    await expect(row(page, category).getByTestId("category-open")).toHaveText("✓ Reviewed");
    await expect(await detail(page, category)).toBeVisible();
    await expect(
      (await detail(page, category)).locator('[data-status="reviewed"]'),
    ).toContainText(`Open ${category}`);
    await mainNotSwapped(page);
  });

  test("a Categories row action updates the Needs review tab count out of band (#395, #2336)", async ({
    page,
  }) => {
    const { category } = await seed(page, "oob");
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();
    const count = page.getByTestId("days-tab-review-count");
    const before = Number.parseInt((await count.textContent())!, 10);

    const rerender = categoryViewResponse(page);
    await (await detail(page, category))
      .locator('[data-status="open"] [data-action="category-mark-reviewed"]')
      .click();
    await rerender;

    if (before > 1) await expect(count).toHaveText(`${before - 1} items`);
    else await expect(count).toHaveCount(0);
    await expect(
      (await detail(page, category)).locator('[data-status="reviewed"]'),
    ).toContainText(`Open ${category}`);
    await mainNotSwapped(page);
  });

  test("a Categories row action also refreshes Needs Review out-of-band on Reconciliation (#395)", async ({
    page,
  }) => {
    const { category } = await seed(page, "oob-recon");
    await openReconciliation(page);
    await row(page, category).getByTestId("category-toggle").click();

    const needsReviewRow = page
      .locator('#needs-review-section .unmatched-transaction-row')
      .filter({ hasText: `Open ${category}` });
    await expect(needsReviewRow).toBeVisible();

    const rerender = categoryViewResponse(page);
    await (await detail(page, category))
      .locator('[data-status="open"] [data-action="category-mark-reviewed"]')
      .click();
    await rerender;

    await expect(needsReviewRow).toHaveCount(0);
  });

  test("a Categories row action keeps the Needs Review selection (#395)", async ({
    page,
  }) => {
    const { category } = await seed(page, "state");
    const other = `E2E-CV-Ticked-${Date.now()}`;
    await createCategory(page, other);
    await createTransaction(page, {
      date: `${MONTH}-07`,
      description: `Ticked ${other}`,
      amount: -33,
      category: other,
    });
    await openReconciliation(page);

    const ticked = page
      .locator("#needs-review-section .unmatched-transaction-row")
      .filter({ hasText: `Ticked ${other}` });
    await ticked.locator(".transaction-checkbox").check();

    await row(page, category).getByTestId("category-toggle").click();
    const rerender = categoryViewResponse(page);
    await (await detail(page, category))
      .locator('[data-status="open"] [data-action="category-mark-reviewed"]')
      .click();
    await rerender;

    await expect(
      page
        .locator("#needs-review-section .unmatched-transaction-row")
        .filter({ hasText: `Ticked ${other}` })
        .locator(".transaction-checkbox"),
    ).toBeChecked();
  });

  test("a Categories row action keeps the selection when the swap settles late (#594)", async ({
    page,
  }) => {
    const { category } = await seed(page, "state");
    const other = `E2E-CV-Ticked-${Date.now()}`;
    await createCategory(page, other);
    await createTransaction(page, {
      date: `${MONTH}-07`,
      description: `Ticked ${other}`,
      amount: -33,
      category: other,
    });
    await openReconciliation(page);
    const settled = await page.evaluateHandle(() => {
      window.htmx.config.defaultSettleDelay = 300;
      const done = new Promise<void>((resolve) => {
        document.addEventListener("htmx:afterSettle", (e) => {
          if ((e.target as Element).matches('[data-testid="category-view"]')) resolve();
        });
      });
      return { done };
    });

    const ticked = page
      .locator("#needs-review-section .unmatched-transaction-row")
      .filter({ hasText: `Ticked ${other}` });
    await ticked.locator(".transaction-checkbox").check();

    await row(page, category).getByTestId("category-toggle").click();
    const rerender = categoryViewResponse(page);
    await (await detail(page, category))
      .locator('[data-status="open"] [data-action="category-mark-reviewed"]')
      .click();
    await rerender;
    await settled.evaluate(({ done }) => done);

    await expect(ticked.locator(".transaction-checkbox")).toBeChecked();
  });

  test("a Categories row action keeps the reviewed list open", async ({ page }) => {
    const { category } = await seed(page, "reviewed-list");
    await createTransaction(page, {
      date: `${MONTH}-08`,
      description: `Second ${category}`,
      amount: -15,
      category,
    });
    await openReconciliation(page);
    await row(page, category).getByTestId("category-toggle").click();

    const markReviewed = async () => {
      const rerender = categoryViewResponse(page);
      await (await detail(page, category))
        .locator('[data-status="open"] [data-action="category-mark-reviewed"]')
        .first()
        .click();
      await rerender;
    };

    await markReviewed();
    const reviewed = page.getByTestId("reviewed-items");
    await expect(reviewed).toBeVisible();
    await reviewed.locator("summary").click();
    await expect(reviewed).toHaveAttribute("open", "");

    await markReviewed();
    await expect(page.getByTestId("reviewed-items")).toHaveAttribute("open", "");
  });

  test("unmatch re-renders the section in place with updated counts", async ({
    page,
  }) => {
    const { category } = await seed(page, "unmatch");
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();

    page.once("dialog", (d) => d.accept());
    const rerender = categoryViewResponse(page);
    await (await detail(page, category))
      .locator('[data-status="matched"] [data-action="remove-match"]')
      .click();
    await rerender;

    await expect(row(page, category).getByTestId("category-open")).toHaveText("2 charges · 1 plan item open");
    await expect(row(page, category).getByTestId("category-toggle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await mainNotSwapped(page);
  });

  test("match from the modal re-renders the section in place", async ({ page }) => {
    const { category, open } = await seed(page, "match");
    const second = await createForecast(page, {
      category,
      amount: -25,
      frequency: "once",
      target_month: MONTH,
      notes: `Second ${category}`,
    });
    forecastIds.push(second.id);
    await openDays(page);
    await expect(row(page, category).getByTestId("category-open")).toHaveText("1 charge · 1 plan item open");
    await row(page, category).getByTestId("category-toggle").click();

    await (await detail(page, category))
      .locator(`#match-display-t-${open.id} button`)
      .first()
      .click();
    const select = page.locator("#match-modal-select");
    await expect(select.locator(`option[value="${second.id}"]`)).toHaveCount(1);
    await select.selectOption(String(second.id));
    page.on("dialog", (d) => d.accept());
    const rerender = categoryViewResponse(page);
    await page.locator('#match-modal [data-testid="match-modal-submit"]').click();
    await rerender;

    await expect(row(page, category).getByTestId("category-open")).toHaveText("✓ Reviewed");
    await mainNotSwapped(page);
  });

  test("picking an option or paging a month in Find Match still re-renders in place (#1582)", async ({ page }) => {
    const { category, open } = await seed(page, "pick");
    const second = await createForecast(page, {
      category,
      amount: -25,
      frequency: "once",
      target_month: MONTH,
      notes: `Second ${category}`,
    });
    forecastIds.push(second.id);
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();
    await (await detail(page, category)).locator(`#match-display-t-${open.id} button`).first().click();

    const modal = page.getByTestId("match-modal");
    const option = page.locator(`#match-modal-select option[value="${second.id}"]`);
    await expect(option).toHaveCount(1);
    await modal.getByRole("button", { name: "Next month" }).click();
    await modal.getByRole("button", { name: "Previous month" }).click();
    await expect(option).toHaveCount(1);
    await option.click();
    await expect(page.locator("#match-modal-select")).toHaveValue(String(second.id));
    page.on("dialog", (d) => d.accept());
    const rerender = categoryViewResponse(page);
    await page.getByTestId("match-modal-submit").click();
    await rerender;

    await expect(row(page, category).getByTestId("category-open")).toHaveText("✓ Reviewed");
    await mainNotSwapped(page);
  });

  test("re-initializes after an HTMX swap of #main without duplicate handlers", async ({
    page,
  }) => {
    const { category } = await seed(page, "swap");
    await openDays(page);
    const toggle = () => row(page, category).getByTestId("category-toggle");
    await toggle().click();

    await page.evaluate(() =>
      document.querySelector('[data-controller="days-tabs"]')?.setAttribute("data-e2e-marker", "kept"),
    );
    await page.evaluate(() => {
      (window as unknown as AppWindow).ReconciliationController.reloadView();
    });
    await expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(0);
    await expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(0);

    // Expanded state survives the swap; one click flips it exactly once.
    await expect(toggle()).toHaveAttribute("aria-expanded", "true");
    await toggle().click();
    await expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  test("a click that starts no row action does not hijack a later full reload", async ({
    page,
  }) => {
    const { category } = await seed(page, "notes");
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();

    const notesRow = page.locator(`${VIEW} .category-notes-row`).filter({ visible: true });
    await notesRow.locator(".category-notes-display").click();
    await notesRow.locator(".btn-cancel-notes").click();

    await page.evaluate(() =>
      document.querySelector('[data-controller="days-tabs"]')?.setAttribute("data-e2e-marker", "kept"),
    );
    await page.evaluate(() => {
      (window as unknown as AppWindow).ReconciliationController.reloadView();
    });
    await expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(0);
    await expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(0);
  });

  test("expanded state does not survive leaving the page", async ({ page }) => {
    const { category } = await seed(page, "visit");
    await openDays(page);
    await row(page, category).getByTestId("category-toggle").click();

    await page.evaluate(() =>
      (window as unknown as AppWindow).htmx.ajax("GET", "/api/transactions", { target: "#main", swap: "innerHTML" }),
    );
    await expect(page.locator(VIEW)).toHaveCount(0);
    await page.evaluate((month) =>
      (window as unknown as AppWindow).htmx.ajax("GET", `/days?month=${month}&tab=categories`, { target: "#main", swap: "innerHTML" }),
    MONTH);

    await expect(row(page, category).getByTestId("category-toggle")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  test("a failed re-render shows an inline error and leaves totals unchanged", async ({
    page,
  }) => {
    const { category } = await seed(page, "error");
    await openDays(page);
    await page.route("**/api/category-view/**", (route) =>
      route.fulfill({ status: 500, body: "boom" }),
    );
    await row(page, category).getByTestId("category-toggle").click();

    await (await detail(page, category))
      .locator('[data-status="open"] [data-action="category-mark-reviewed"]')
      .click();

    await expect(page.locator(`${VIEW} .alert-error`)).toHaveText(
      `Couldn't update ${category}. Try again.`,
    );
    await expect(row(page, category).getByTestId("category-open")).toHaveText("1 open");
  });

  test("at phone width each row is two lines with no horizontal scroll", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const { category } = await seed(page, "phone");
    await openDays(page);

    const r = row(page, category);
    await expect(r.getByTestId("category-plan")).toBeHidden();
    await expect(r.locator(".category-row-summary")).toHaveText(
      "of $100.00 plan · $15.00 over · 2 charges · 1 open",
    );
    await r.getByTestId("category-toggle").click();
    await expect(await detail(page, category)).toBeVisible();

    const overflow = await page
      .locator(VIEW)
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const box = await page.locator(VIEW).boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  });

  test("at 700px, between the old 600px and the 768px nav breakpoint, rows stack with no side scroll (#1209)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 700, height: 800 });
    const { category } = await seed(page, "tablet");
    await openDays(page);

    const r = row(page, category);
    await expect(r.getByTestId("category-plan")).toBeHidden();
    await expect(r.locator(".category-row-summary")).toHaveText(
      "of $100.00 plan · $15.00 over · 2 charges · 1 open",
    );
    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(pageOverflow).toBeLessThanOrEqual(0);
  });

  test("the Needs Review category name shows on the shared row at 700px and 800px (#1209, #2046)", async ({
    page,
  }) => {
    await seed(page, "name");
    for (const width of [700, 800]) {
      await page.setViewportSize({ width, height: 800 });
      await openDays(page, "review");
      await expect(page.locator('#needs-review-section [data-fact="category"] .txn-row-value').first()).toBeVisible();
    }
  });

  /** #1091: one category under a $600 monthly budget with an $80 charge, one with a $40 charge and no plan. */
  async function seedBudgets(page: Page, label: string) {
    const budgeted = `E2E-CVB-${label}-${Date.now()}`;
    const unplanned = `E2E-CVU-${label}-${Date.now()}`;
    await createCategory(page, budgeted);
    await createCategory(page, unplanned);
    const budget = await createForecast(page, {
      category: budgeted,
      amount: -600,
      frequency: "monthly",
      target_month: MONTH,
      forecast_type: "category",
    });
    forecastIds.push(budget.id);
    await createTransaction(page, {
      date: `${MONTH}-05`,
      description: `Shop ${budgeted}`,
      amount: -80,
      category: budgeted,
    });
    await createTransaction(page, {
      date: `${MONTH}-06`,
      description: `Shop ${unplanned}`,
      amount: -40,
      category: unplanned,
    });
    return { budgeted, unplanned, budget };
  }

  async function budgetLine(page: Page, category: string) {
    const toggle = row(page, category).getByTestId("category-toggle");
    const id = await row(page, category).getAttribute("data-category-id");
    const line = page.locator(
      `${VIEW} .category-budget-row[data-parent-id="${id}"] [data-testid="category-budget-line"]`,
    );
    return { toggle, line };
  }

  test("a budgeted row shows the ◆ marker and a Budget line with Edit and Remove (#1091)", async ({
    page,
  }) => {
    const { budgeted } = await seedBudgets(page, "marker");
    await openDays(page);

    const marker = row(page, budgeted).getByTestId("category-budget-marker");
    await expect(marker).toBeVisible();
    await expect(marker).toHaveAttribute("title", "Category budget: $600.00/mo");
    await expect(row(page, budgeted).getByTestId("category-set-plan")).toHaveCount(0);

    const { toggle, line } = await budgetLine(page, budgeted);
    await expect(line).toBeHidden();
    await toggle.click();
    await expect(line).toBeVisible();
    await expect(line).toContainText("Budget: $600.00/mo");
    await expect(line.getByTestId("category-budget-edit")).toBeVisible();
    await expect(line.getByTestId("category-budget-remove")).toBeVisible();

    const inline = await page
      .locator(`${VIEW} [data-testid="category-budget-line"] *, ${VIEW} [data-testid="category-plan"] *`)
      .evaluateAll((els) =>
        els.filter((el) => [...el.attributes].some((a) => a.name.startsWith("on"))).length,
      );
    expect(inline).toBe(0);
  });

  test("spending with no plan shows Set plan, which opens the budget modal on Days (#1091, #1093)", async ({
    page,
  }) => {
    const { unplanned } = await seedBudgets(page, "setplan");
    await openDays(page);

    const setPlan = row(page, unplanned).getByTestId("category-set-plan");
    await expect(setPlan).toHaveText("Set plan");
    await expect(row(page, unplanned).getByTestId("category-budget-marker")).toHaveCount(0);

    const { toggle, line } = await budgetLine(page, unplanned);
    await toggle.click();
    await expect(line.getByTestId("category-set-budget")).toHaveText(
      `+ Set a budget for ${unplanned}`,
    );

    await setPlan.click();
    await expect(page.getByTestId("category-budget-modal")).toBeVisible();
    await expect(page).toHaveURL(/\/days/);
  });

  test("a delayed budget shows its state on the Budget line and no marker (#1091)", async ({
    page,
  }) => {
    const { budgeted, budget } = await seedBudgets(page, "delayed");
    const [y, m] = MONTH.split("-").map(Number);
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    const res = await page.request.post(`/api/forecast/items/${budget.id}/delay`, {
      data: { fromMonth: MONTH, toMonth: next },
    });
    expect(res.ok()).toBe(true);
    const delayId = (await res.json()).data.delay.id;

    try {
      await openDays(page);
      await expect(row(page, budgeted).getByTestId("category-budget-marker")).toHaveCount(0);
      const { toggle, line } = await budgetLine(page, budgeted);
      await toggle.click();
      await expect(line).toContainText("delayed to");
      await expect(line.getByTestId("category-budget-edit")).toBeVisible();
      await expect(line.getByTestId("category-budget-remove")).toHaveCount(0);
    } finally {
      await page.request.delete(`/api/forecast/delays/${delayId}`);
    }
  });

  test("the Budget line follows expand state after an HTMX swap of #main (#1091)", async ({
    page,
  }) => {
    const { budgeted } = await seedBudgets(page, "swap");
    await openDays(page);
    const { toggle, line } = await budgetLine(page, budgeted);
    await toggle.click();
    await expect(line).toBeVisible();

    await page.evaluate(() =>
      document.querySelector('[data-controller="days-tabs"]')?.setAttribute("data-e2e-marker", "kept"),
    );
    await page.evaluate(() => {
      (window as unknown as AppWindow).ReconciliationController.reloadView();
    });
    await expect(page.locator('[data-controller="days-tabs"][data-e2e-marker="kept"]')).toHaveCount(0);

    const after = await budgetLine(page, budgeted);
    await expect(after.line).toBeVisible();
    await after.toggle.click();
    await expect(after.line).toBeHidden();
  });

  test("at 600px the marker and Set plan fold into the summary with no horizontal scroll (#1091)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 600, height: 800 });
    const { budgeted, unplanned } = await seedBudgets(page, "phone");
    await openDays(page);

    await expect(row(page, budgeted).locator(".category-row-summary")).toHaveText(
      /^of \$600\.00 plan · \$520\.00 under · (on pace|\$[\d,]+ (ahead of|under) pace) · 1 charge · ✓ Reviewed · budget$/,
    );
    const summary = row(page, unplanned).locator(".category-row-summary");
    await expect(summary.getByRole("button", { name: "Set plan" })).toBeVisible();

    await (await budgetLine(page, budgeted)).toggle.click();
    await (await budgetLine(page, unplanned)).toggle.click();
    const overflow = await page
      .locator(VIEW)
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const box = await page.locator(VIEW).boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(600);
  });
});
