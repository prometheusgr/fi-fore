import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { monthLabel, planRow } from "./helpers/planItems";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getNextMonth } from "./helpers/test-data";

// Plan items, decisions first (#2462): the period month, one bar, Show chips, groups by state and the shared compact row.


test.describe("Plan items (#2462)", () => {
  test("opens from the sidebar on this month, decisions first, the rest folded", async ({ page }) => {
    const month = getCurrentMonth();
    await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: month, notes: "Rent" });
    await createForecast(page, { category: "Insurance", amount: -600, frequency: "yearly", target_month: getNextMonth(month), notes: "Car insurance" });

    await page.goto("/days");
    const bar = page.getByTestId("nav-bar");
    await bar.getByTestId("nav-more-toggle").click();
    const moreMenu = bar.getByTestId("nav-more-menu");
    await Promise.all([page.waitForURL("**/api/forecasts"), moreMenu.getByTestId("nav-item-forecasts").click()]);

    await expect(moreMenu.getByTestId("nav-item-forecasts")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1, name: "Plan items" })).toBeVisible();
    await expect(page.getByTestId("plan-period-label")).toHaveText(monthLabel(month));
    await expect(page.getByTestId("plan-answer-decisions")).toHaveText(/Nothing needs a decision/);

    const notDue = page.locator('[data-group-key="not-due"]');
    await expect(notDue.locator("summary")).toContainText("Car insurance");
    await expect(planRow(page, "Car insurance")).toBeHidden();
    await notDue.locator("summary").click();
    await expect(planRow(page, "Car insurance")).toContainText("Yearly");
    await expect(page.locator("table")).toHaveCount(0);
  });

  test("steps to another month and deep links it, filters kept", async ({ page }) => {
    const month = getCurrentMonth();
    const next = getNextMonth(month);
    await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: month, notes: "Rent" });
    await page.goto(`/api/forecasts?month=${month}&category=Rent`);

    await withHtmxSwap(page, () => page.getByTestId("plan-period-next").click());
    await expect(page).toHaveURL(new RegExp(`month=${next}&category=Rent`));
    await expect(page.getByTestId("plan-period-label")).toHaveText(monthLabel(next));
    await expect(page.getByRole("button", { name: "Remove filter: Category Rent" })).toBeVisible();
  });

  test("searches as you type, names the filter, and clears it", async ({ page }) => {
    const month = getCurrentMonth();
    await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: month, notes: "Rent" });
    await createForecast(page, { category: "Utilities", amount: -80, frequency: "monthly", target_month: month, notes: "Water" });
    await page.goto("/api/forecasts?show=not-seen");
    await expect(planRow(page, "Water")).toBeVisible();

    await Promise.all([page.waitForURL(/q=wat/), page.getByLabel("Search plan items").fill("wat")]);
    await expect(planRow(page, "Rent")).toHaveCount(0);
    await expect(planRow(page, "Water")).toBeVisible();
    const chip = page.getByRole("button", { name: "Remove filter: Search “wat”" });
    await expect(chip).toBeVisible();

    await Promise.all([page.waitForURL((url) => !url.search.includes("q=")), chip.click()]);
    await expect(planRow(page, "Rent")).toBeVisible();
  });

  test("counts each Show chip as the rows it shows", async ({ page }) => {
    const month = getCurrentMonth();
    await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: month, notes: "Rent" });
    await createForecast(page, { category: "Insurance", amount: -600, frequency: "yearly", target_month: getNextMonth(month), notes: "Car insurance" });
    await page.goto("/api/forecasts");

    const notDue = page.getByTestId("plan-show").locator('[data-show="not-due"]');
    await expect(notDue).toHaveText(/Not due 1/);
    await Promise.all([page.waitForURL(/show=not-due/), notDue.click()]);
    await expect(page.getByTestId("plan-show").locator('[data-show="not-due"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("txn-row")).toHaveCount(1);
    await expect(planRow(page, "Car insurance")).toBeVisible();
  });

  test("groups by Bucket with each group's monthly total, and keeps it for the next visit", async ({ page }) => {
    const month = getCurrentMonth();
    await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: month, notes: "Rent" });
    await page.goto("/api/forecasts");

    const group = page.getByTestId("plan-group-by");
    await Promise.all([page.waitForResponse((r) => r.url().includes("group=bucket")), group.getByRole("button", { name: "Bucket" }).click()]);
    await expect(group.getByRole("button", { name: "Bucket" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("plan-group").first().locator("summary")).toContainText("$1,500 a month");

    await page.goto("/api/forecasts");
    await expect(page.getByTestId("plan-group-by").getByRole("button", { name: "Bucket" })).toHaveAttribute("aria-pressed", "true");
  });

  test("edits from ⋯ in the shared form and stays on the page with its filters and the group it opened", async ({ page }) => {
    await createCategory(page, "Gym");
    await createForecast(page, { category: "Gym", amount: -50, frequency: "monthly", target_month: getCurrentMonth(), notes: "Gym" });
    await page.goto("/api/forecasts?category=Gym");
    await page.locator('[data-group-key="not-seen"] > summary').click();

    const row = planRow(page, "Gym");
    await row.getByRole("button", { name: "Other actions for Gym" }).click();
    await row.getByRole("menuitem", { name: "Edit" }).click();
    const modal = page.getByTestId("forecast-modal");
    await expect(modal).toBeVisible();
    await modal.getByLabel("Amount *").fill("-65");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/forecasts?month=") && r.url().includes("category=Gym")),
      modal.locator('button[type="submit"]').click(),
    ]);

    await expect(planRow(page, "Gym")).toContainText("-$65.00");
    await expect(planRow(page, "Gym")).toBeVisible();
  });

  test("deletes from ⋯ with no confirm, and Undo puts the line back", async ({ page }) => {
    await createForecast(page, { category: "Rent", amount: -1500, frequency: "monthly", target_month: getCurrentMonth(), notes: "Rent" });
    let dialogs = 0;
    page.on("dialog", (dialog) => {
      dialogs += 1;
      dialog.dismiss();
    });
    await page.goto("/api/forecasts?show=not-seen");

    const row = planRow(page, "Rent");
    await row.getByRole("button", { name: "Other actions for Rent" }).click();
    await withHtmxSwap(page, () => row.getByRole("menuitem", { name: "Delete" }).click());
    await expect(page.getByTestId("undo-notice")).toContainText("Deleted Rent.");
    await expect(planRow(page, "Rent")).toHaveCount(0);

    await withHtmxSwap(page, () => page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click());
    await expect(planRow(page, "Rent")).toHaveCount(1);
    expect(dialogs).toBe(0);
  });

  test("accepts a suggested match in place and moves the line to Matched", async ({ page }) => {
    const month = getCurrentMonth();
    await createCategory(page, "Streaming");
    await createForecast(page, { category: "Streaming", amount: -42, frequency: "monthly", target_month: month, notes: "STREAMING CO" });
    await createTransaction(page, { date: `${month}-01`, description: "STREAMING CO", amount: -42, category: "Streaming" });
    await page.goto("/api/forecasts");

    const row = page.locator('[data-group-key="decide"]').getByTestId("txn-row").filter({ hasText: "STREAMING CO" });
    await expect(row.getByTestId("plan-row-tag")).toContainText("Match suggested: STREAMING CO");
    await withHtmxSwap(page, () => row.getByRole("button", { name: "Accept" }).click());

    await expect(page.locator('[data-group-key="matched"] summary')).toContainText("STREAMING CO");
  });

  test("fits Include what-if on one line at 1280, and shows what-if lines read-only when asked", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const res = await page.request.post("/api/scenarios", { data: { name: "Move", start_month: getCurrentMonth(), is_active: false } });
    const scenarioId = (await res.json()).id;
    await page.request.post(`/api/scenarios/${scenarioId}/items`, {
      data: { category: "Rent", amount: -250, frequency: "monthly", target_month: getCurrentMonth(), notes: "New flat" },
    });
    await page.goto("/api/forecasts");

    await page.getByRole("button", { name: "Filters" }).click();
    const whatIf = page.getByLabel("Include what-if");
    await expect(whatIf).not.toBeChecked();
    const box = (await page.locator(".plan-whatif").boundingBox())!;
    expect(box.height).toBeLessThan(50);
    expect(box.x + box.width).toBeLessThanOrEqual(1280);

    await Promise.all([page.waitForResponse((r) => r.url().includes("whatif=1")), whatIf.check()]);
    await page.locator('[data-group-key="what-if"] summary').click();
    const row = planRow(page, "New flat");
    await expect(row.getByTestId("plan-row-tag")).toHaveText("What-if: Move");
    await expect(row.getByRole("button", { name: /Other actions/ })).toHaveCount(0);
    await expect(row.getByRole("link", { name: "Open in What-if ›" })).toHaveAttribute("href", `/api/scenarios?compare=${scenarioId}`);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("folds each row with no sideways scroll, and keeps ⋯ on screen", async ({ page }) => {
      await createForecast(page, { category: "Groceries", amount: -620, frequency: "monthly", target_month: getCurrentMonth(), notes: "Groceries and household" });
      await page.goto("/api/forecasts?show=not-seen");

      const row = planRow(page, "Groceries and household");
      await row.scrollIntoViewIfNeeded();
      await expect(row.getByRole("button", { name: /Other actions/ })).toBeInViewport();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
});
