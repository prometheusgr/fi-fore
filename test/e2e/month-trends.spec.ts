import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";
import { openSampleFromSetup } from "./helpers/sample";

// #2432, #2517: Month opens on the overview chart, then the ratio trend, money and cash, and the months side by side, over one range.

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

async function openSampleHousehold(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  await openSampleFromSetup(page);
}

// A parent's children, and their plan buttons, stay hidden until its row is opened (#2767).
async function openCategoryGroups(page: Page): Promise<void> {
  for (const toggle of await page.getByTestId("month-group-toggle").all()) await toggle.click();
}

async function openMonth(page: Page): Promise<void> {
  await openSampleHousehold(page);
  // The range is a saved preference: a test that picked 6 months must not leave it for the next.
  expect((await page.request.put("/api/month/range", { form: { range: "12" } })).ok()).toBe(true);
  expect((await page.request.put("/api/month/account-types", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, data: "accountTypes=cash&accountTypes=credit" })).ok()).toBe(true);
  await gotoAndWaitForHtmxSettle(page, "/api/month");
  await expect(page.getByTestId("month-ratio-trend")).toBeVisible();
}

async function sideScroll(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test.describe("Month trends (#2432)", () => {
  test.describe("at 1280 px", () => {
    test.use({ viewport: DESKTOP });

    test("opens from the navigation on the three sections, each with its sentence", async ({ page }) => {
      await openSampleHousehold(page);
      await page.getByRole("link", { name: "Trends", exact: true }).first().click();
      await expect(page).toHaveURL(/\/api\/month$/);
      await expect(page.locator("nav.nav-bar a", { hasText: "Trends" }).first()).toHaveClass(/active/);
      for (const id of ["month-ratio-trend", "month-money-trend", "month-cash-trend", "month-side-by-side", "month-overview-chart"]) {
        await expect(page.getByTestId(id)).toBeVisible();
      }
      await expect(page.getByTestId("month-ratio-reading")).not.toBeEmpty();
      await expect(page.getByTestId("month-definition")).toHaveCount(1);
      await expect(page.getByTestId("month-overview-canvas")).toHaveAttribute("data-drawn", "true");
      expect(await sideScroll(page)).toBeLessThanOrEqual(0);
    });

    test("Spent opens this month's Unplanned filter on Transactions (#2492)", async ({ page }) => {
      await openMonth(page);
      await page.getByTestId("month-unplanned-link").click();
      await expect(page).toHaveURL(/\/api\/transactions\?unplanned=1&month=\d{4}-\d{2}$/);
      await expect(page.getByTestId("txn-range")).toBeVisible();
      await expect(page.getByTestId("transaction-filter-chips").getByRole("button", { name: /Unplanned/ })).toBeVisible();
    });

    test("one range control redraws every section over 6 months", async ({ page }) => {
      await openMonth(page);
      const range = page.getByTestId("month-range");
      await expect(range.getByRole("button", { name: "12 months" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("month-ratio-row")).toHaveCount(12);
      await withHtmxSwap(page, () => range.getByRole("button", { name: "6 months" }).click());
      await expect(page.getByTestId("month-range").getByRole("button", { name: "6 months" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("month-ratio-row")).toHaveCount(6);
      await expect(page.locator('[data-testid="month-side-by-side"] thead th[data-month]')).toHaveCount(6);
      await page.reload();
      await expect(page.getByTestId("month-ratio-row")).toHaveCount(6);
    });

    test("Investment starts unchecked; checking it redraws Trends with the brokerage and stays checked (#2698)", async ({ page }) => {
      await openMonth(page);
      const types = page.getByTestId("month-account-types");
      await expect(types.getByRole("checkbox", { name: "Cash" })).toBeChecked();
      await expect(types.getByRole("checkbox", { name: "Credit" })).toBeChecked();
      await expect(types.getByRole("checkbox", { name: "Investment" })).not.toBeChecked();
      const money = await page.getByTestId("month-money-trend").innerText();
      await withHtmxSwap(page, () => types.getByRole("checkbox", { name: "Investment" }).check());
      await expect(page.getByTestId("month-account-types").getByRole("checkbox", { name: "Investment" })).toBeChecked();
      await expect(page.getByTestId("month-money-trend")).not.toHaveText(money);
      await page.reload();
      await expect(page.getByTestId("month-account-types").getByRole("checkbox", { name: "Investment" })).toBeChecked();
    });

    test("the last account type left checked stays checked (#2698)", async ({ page }) => {
      await openMonth(page);
      const types = page.getByTestId("month-account-types");
      await withHtmxSwap(page, () => types.getByRole("checkbox", { name: "Credit" }).uncheck());
      const cash = page.getByTestId("month-account-types").getByRole("checkbox", { name: "Cash" });
      await cash.click();
      await expect(cash).toBeChecked();
    });

    test("a save that fails says so and leaves the boxes as they were (#2698)", async ({ page }) => {
      await openMonth(page);
      await page.route("**/api/month/account-types", (route) => route.fulfill({ status: 500, contentType: "text/html", body: "<p>Something went wrong. Try again.</p>" }));
      const investment = page.getByTestId("month-account-types").getByRole("checkbox", { name: "Investment" });
      // Not check(): it asserts the box stays checked, and the failed save may already have cleared it.
      await investment.click();
      await expect(page.getByTestId("htmx-error")).toBeVisible();
      await expect(investment).not.toBeChecked();
    });

    test("Add to plan plans an unplanned category in place; Update plan opens the line on Plan items (#2464)", async ({ page }) => {
      await openMonth(page);
      await openCategoryGroups(page);
      const update = page.getByRole("link", { name: /^Update plan to \$/ }).first();
      await expect(update).toHaveAttribute("href", /^\/api\/forecasts\?month=\d{4}-\d{2}&show=off-plan&update=\d+&back=month$/);
      const row = page.locator("tr.month-category-row", { has: page.getByRole("button", { name: /^Add to plan at \$/ }) }).first();
      const button = row.getByRole("button", { name: /^Add to plan at \$/ });
      const category = (await row.getAttribute("data-category"))!;
      await withHtmxSwap(page, () => button.click());
      const status = page.getByTestId("month-status");
      await expect(status).toContainText(`${category} now planned at`);
      await expect(status).toBeFocused();
      await expect(status.getByRole("link", { name: "See the plan line ›" })).toHaveAttribute("href", `/api/forecasts?category=${encodeURIComponent(category)}`);
    });

    test("Undo after Add to plan removes the added line and Month refreshes (#2493)", async ({ page }) => {
      await openMonth(page);
      await openCategoryGroups(page);
      const add = /^Add to plan at \$/;
      const row = page.locator("tr.month-category-row", { has: page.getByRole("button", { name: add }) }).first();
      const category = (await row.getAttribute("data-category"))!;
      await withHtmxSwap(page, () => row.getByRole("button", { name: add }).click());
      await expect(page.getByTestId("month-status")).toContainText(`${category} now planned at`);
      const notice = page.getByTestId("undo-notice");
      await expect(notice).toBeVisible();
      await withHtmxSwap(page, () => notice.getByRole("button", { name: "Undo" }).click());
      await expect(page.getByTestId("undo-notice")).toHaveCount(0);
      await expect(page.getByTestId("month-status")).toHaveCount(0);
      await openCategoryGroups(page);
      await expect(page.locator(`tr.month-category-row[data-category="${category}"]`).getByRole("button", { name: add })).toBeVisible();
    });

    test("keeps Print and Export Markdown under the ⋯ menu", async ({ page }) => {
      await openMonth(page);
      await page.getByRole("button", { name: "More for Trends" }).click();
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Export Markdown" }).click()]);
      expect(download.suggestedFilename()).toMatch(/^month-trends-\d{4}-\d{2}\.md$/);
    });

    test("hovering a category row draws its line on the overview chart, hovering a month finds it in the table", async ({ page }) => {
      await openMonth(page);
      const row = page.locator("tr.month-category-row").first();
      await row.hover();
      await expect(row).toHaveClass(/is-highlighted/);
      await page.getByTestId("month-overview-canvas").hover();
      await expect(page.locator(".month-table th.is-highlighted")).toHaveCount(1);
    });

    test("old Month addresses land on the trends page", async ({ page }) => {
      await openSampleHousehold(page);
      for (const old of ["/api/dashboard", "/api/forecast/projection", "/api/monthly-summary"]) {
        await page.goto(old);
        await expect(page).toHaveURL(/\/api\/month$/);
        await expect(page.getByTestId("month-ratio-trend")).toBeVisible();
      }
    });
  });

  test.describe("at 390 px", () => {
    test.use({ viewport: PHONE });

    test("reads without side scroll; the months scroll in their own frame with the row names pinned", async ({ page }) => {
      await openMonth(page);
      expect(await sideScroll(page)).toBeLessThanOrEqual(0);
      const frame = page.getByTestId("month-table-frame");
      const fits = await frame.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, left: el.scrollLeft }));
      expect(fits.scroll).toBeGreaterThan(fits.client);
      expect(fits.left).toBeGreaterThan(0);
      const current = frame.locator("thead th.is-current");
      const frameBox = (await frame.boundingBox())!;
      const currentBox = (await current.boundingBox())!;
      expect(currentBox.x).toBeGreaterThanOrEqual(frameBox.x);
      expect(currentBox.x + currentBox.width).toBeLessThanOrEqual(frameBox.x + frameBox.width + 1);
      const label = frame.locator('tr[data-line="spent"] th[scope="row"]');
      expect(Math.round((await label.boundingBox())!.x)).toBe(Math.round(frameBox.x + 1));
    });

    test("Update plan works from the pinned row name", async ({ page }) => {
      await openMonth(page);
      const button = page.getByRole("button", { name: /^(Update|Add to) plan/ }).first();
      await withHtmxSwap(page, () => button.click());
      await expect(page.getByTestId("month-status")).toContainText("now planned at");
      expect(await sideScroll(page)).toBeLessThanOrEqual(0);
    });
  });
});
