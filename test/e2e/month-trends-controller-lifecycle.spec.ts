import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";
import { openSampleFromSetup } from "./helpers/sample";

// #2432: the Month trends controller binds once, re-binds after a swap and draws one chart per canvas.

async function countPrints(page: import("@playwright/test").Page): Promise<void> {
  await page.evaluate(() => {
    const scope = window as unknown as { __prints: number };
    scope.__prints = 0;
    window.print = () => {
      scope.__prints += 1;
    };
  });
}

const prints = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __prints: number }).__prints);

test.describe("MonthTrendsController lifecycle (#2432)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await openSampleFromSetup(page);
  });

  test("binds on a direct load, with no inline handlers", async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/api/month");
    const root = page.locator('[data-controller="month-trends"]');
    await expect(root).toHaveAttribute("data-bound", "true");
    await expect(page.getByTestId("month-overview-canvas")).toHaveAttribute("data-drawn", "true");
    expect(await root.evaluate((el) => el.querySelectorAll("[onclick], [onchange], [onsubmit]").length)).toBe(0);
    await countPrints(page);
    await page.getByRole("button", { name: "More for Trends" }).click();
    await page.getByRole("menuitem", { name: "Print" }).click();
    expect(await prints(page)).toBe(1);
  });

  test("re-binds once after the range swaps the page in, and draws one chart", async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/api/month");
    await withHtmxSwap(page, () => page.getByTestId("month-range").getByRole("button", { name: "6 months" }).click());
    await withHtmxSwap(page, () => page.getByTestId("month-range").getByRole("button", { name: "12 months" }).click());
    await expect(page.locator('[data-controller="month-trends"]')).toHaveAttribute("data-bound", "true");
    await expect(page.getByTestId("month-overview-canvas")).toHaveAttribute("data-drawn", "true");
    expect(await page.evaluate(() => {
      const chart = (window as unknown as { Chart: { instances: Record<string, unknown> } }).Chart;
      return Object.keys(chart.instances).length;
    })).toBe(1);
    await countPrints(page);
    await page.getByRole("button", { name: "More for Trends" }).click();
    await page.getByRole("menuitem", { name: "Print" }).click();
    expect(await prints(page)).toBe(1);
  });

  test("redraws the chart after a plan change swaps the body in", async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/api/month");
    await withHtmxSwap(page, () => page.getByRole("button", { name: /^(Update|Add to) plan/ }).first().click());
    await expect(page.getByTestId("month-status")).toBeVisible();
    await expect(page.getByTestId("month-overview-canvas")).toHaveAttribute("data-drawn", "true");
    expect(await page.evaluate(() => Object.keys((window as unknown as { Chart: { instances: Record<string, unknown> } }).Chart.instances).length)).toBe(1);
  });

  test("Try a change opens and closes once after the range swaps the page in (#2582)", async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/api/month");
    await withHtmxSwap(page, () => page.getByTestId("month-range").getByRole("button", { name: "6 months" }).click());
    await withHtmxSwap(page, () => page.getByTestId("month-range").getByRole("button", { name: "12 months" }).click());
    const chip = page.getByTestId("needs-change").getByRole("button", { name: "A roommate" });
    await withHtmxSwap(page, () => chip.click());
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("needs-change-form")).toHaveCount(1);
    await page.getByTestId("needs-change-close").click();
    await expect(page.getByTestId("needs-change-form")).toHaveCount(0);
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await expect(chip).toBeFocused();
  });

  test("navigating away and back through htmx binds the new page", async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/api/month");
    await withHtmxSwap(page, () => page.getByTestId("month-ratio-breakdown").click());
    await expect(page).toHaveURL(/\/api\/month\/mix/);
    await withHtmxSwap(page, () => page.getByTestId("month-trends-link").click());
    await expect(page.locator('[data-controller="month-trends"]')).toHaveAttribute("data-bound", "true");
    await expect(page.getByTestId("month-overview-canvas")).toHaveAttribute("data-drawn", "true");
  });
});

test.describe("Month trends category groups (#2767)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await openSampleFromSetup(page);
  });

  test("a parent opens and closes its children, again after a swap, and print opens them", async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/api/month");
    const toggle = page.getByTestId("month-group-toggle").first();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const parent = await toggle.evaluate((el) => (el.closest("tr") as HTMLElement).dataset.group as string);
    const children = page.locator(`tr.month-child-row[data-parent="${parent}"]`);
    await expect(children.first()).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(children.first()).toBeVisible();
    await toggle.click();
    await expect(children.first()).toBeHidden();

    await withHtmxSwap(page, () => page.getByTestId("month-range").getByRole("button", { name: "6 months" }).click());
    const swapped = page.getByTestId("month-group-toggle").first();
    await swapped.click();
    await expect(swapped).toHaveAttribute("aria-expanded", "true");
    await swapped.click();
    await expect(swapped).toHaveAttribute("aria-expanded", "false");

    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    await expect(swapped).toHaveAttribute("aria-expanded", "true");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(swapped).toHaveAttribute("aria-expanded", "false");
  });
});
