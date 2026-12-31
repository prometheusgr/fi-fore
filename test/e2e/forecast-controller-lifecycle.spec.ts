import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { planRow, planRowAction, shortMonthLabel } from "./helpers/planItems";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { openSampleFromSetup } from "./helpers/sample";

// Plan items' controller (#2462): binds on first load and after an htmx swap, once, with no inline handlers.

test.describe("Plan items controller lifecycle (#2462)", () => {
  test("opens the add form on first load, with no inline handlers", async ({ page }) => {
    await page.goto("/api/forecasts");

    await expect(page.locator('[data-controller="plan-items"] [onclick], [data-controller="plan-items"] [onchange]')).toHaveCount(0);
    await page.getByTestId("plan-add").click();
    await expect(page.locator("#forecast-modal.active")).toBeVisible();
    await expect(page.getByLabel("Category *")).toBeVisible();
    await page.locator("#forecast-modal").getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("#forecast-modal")).not.toHaveClass(/active/);
  });

  test("binds again after arriving through an htmx swap, and only once after the results swap", async ({ page }) => {
    await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: getCurrentMonth(), notes: "Rent" });
    await page.goto("/days");
    await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByTestId("nav-item-forecasts").click());

    const filters = page.getByRole("button", { name: "Filters" });
    await filters.click();
    await expect(filters).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("plan-filter-panel")).toBeVisible();

    await Promise.all([page.waitForURL(/show=not-seen/), page.getByTestId("plan-show").locator('[data-show="not-seen"]').click()]);
    // A doubled listener would toggle the panel twice and leave it as it was.
    await filters.click();
    await expect(filters).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("plan-filter-panel")).toBeHidden();

    await page.getByTestId("plan-add").click();
    await expect(page.locator("#forecast-modal.active")).toHaveCount(1);
  });

  test("works after a reload", async ({ page }) => {
    await page.goto("/api/forecasts");
    await page.reload();
    await page.getByTestId("plan-add").click();
    await expect(page.locator("#forecast-modal.active")).toBeVisible();
  });

  test("Find match under ⋯ works after a swap, opens once, and the row's tag updates in place (#2508)", async ({ page }) => {
    const month = getCurrentMonth();
    const category = `E2E-FM-${Date.now()}`;
    await createCategory(page, category);
    await createForecast(page, { category, amount: -42, frequency: "monthly", target_month: month, notes: "Gym fee" });
    await createTransaction(page, { date: `${month}-03`, description: "GYM FEE", amount: -42, category });
    await page.goto("/days");
    await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByTestId("nav-item-forecasts").click());
    await planRowAction(page, "Find match", /Gym fee/);
    await expect(page.getByTestId("match-modal")).toBeVisible();
    await expect(page.locator("#match-modal.active")).toHaveCount(1);
    await Promise.all([
      page.waitForResponse((resp) => resp.url().endsWith("/api/reconciliation/data/match") && resp.request().method() === "POST"),
      page.getByTestId("match-modal-submit").click(),
    ]);
    await expect(page.getByTestId("match-modal")).toBeHidden();
    await expect(planRow(page, /Gym fee/).getByTestId("plan-row-tag")).toContainText("Matched");
  });

  test("Skip, Change from and End after under ⋯ work after swaps, each sending once (#2463)", async ({ page }) => {
    const month = getCurrentMonth();
    await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: getPreviousMonth(month), notes: "Rent" });
    const writes: string[] = [];
    page.on("request", (req) => {
      if (req.method() !== "GET" && req.url().includes("/api/forecast/items/")) writes.push(`${req.method()} ${new URL(req.url()).pathname}`);
    });
    await page.goto("/days");
    await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByTestId("nav-item-forecasts").click());
    await Promise.all([page.waitForURL(/show=not-seen/), page.getByTestId("plan-show").locator('[data-show="not-seen"]').click()]);

    await planRowAction(page, "Change from", "Rent");
    const dialog = page.getByRole("dialog", { name: `Change Rent from ${shortMonthLabel(month)}` });
    await dialog.getByLabel("New amount").fill("-1550");
    await withHtmxSwap(page, () => dialog.getByRole("button", { name: "Save" }).click());
    await expect(planRow(page, "Rent").first()).toContainText("-$1,550.00");

    await withHtmxSwap(page, () => planRowAction(page, "End after", "Rent"));
    await expect(page.getByTestId("undo-notice")).toContainText("Rent ends after");
    await withHtmxSwap(page, () => planRowAction(page, "Skip", "Rent"));
    await expect(page.getByTestId("undo-notice")).toContainText("Skipped Rent");

    expect(writes.filter((w) => w.endsWith("/change-from"))).toHaveLength(1);
    expect(writes.filter((w) => w.endsWith("/end-month"))).toHaveLength(1);
    expect(writes.filter((w) => w.endsWith("/cancel"))).toHaveLength(1);
  });

  test("Update plan works after swaps: one read of the months, All fields toggles once, Save sends once (#2464)", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await openSampleFromSetup(page);
    expect((await page.request.post("/api/sample/reset")).ok()).toBe(true);
    const calls: string[] = [];
    page.on("request", (req) => {
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/update-plan") || path.endsWith("/change-from")) calls.push(`${req.method()} ${path.split("/").pop()}`);
    });
    await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByTestId("nav-item-forecasts").click());
    await Promise.all([page.waitForURL(/show=off-plan/), page.getByTestId("plan-show").locator('[data-show="off-plan"]').click()]);

    const row = planRow(page, "Groceries").filter({ has: page.getByTestId("plan-update") });
    await Promise.all([page.waitForResponse((r) => r.url().includes("/update-plan")), row.getByTestId("plan-update").click()]);
    const dialog = page.locator("#forecast-modal");
    const toggle = dialog.getByRole("button", { name: "All fields" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await withHtmxSwap(page, () => dialog.getByRole("button", { name: /^Update to / }).click());
    await expect(page.getByTestId("undo-notice")).toBeVisible();

    expect(calls).toEqual(["GET update-plan", "POST change-from"]);
  });
});
