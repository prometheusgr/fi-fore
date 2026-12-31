import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createForecast, seedOnboardedHousehold } from "./helpers/test-data";

// #1858: public/home-controller.js draws Home's income, spending and net chart once per card swap, with no inline handlers.

async function seedHome(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const account = await page.request.post("/api/accounts", { data: { name: "Lifecycle Checking", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createForecast(page, { category: `E2E-HOME-${Date.now()}`, amount: 500, frequency: "monthly", account_type: "cash" });
}

function chartCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const chart = (window as unknown as { Chart: { getChart(el: Element): unknown } }).Chart;
    const canvases = Array.from(document.querySelectorAll('[data-testid="home-months-chart"] canvas'));
    return canvases.length + canvases.filter((canvas) => chart.getChart(canvas)).length;
  });
}

test.describe("Home - controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seedHome(page);
  });

  test("draws the chart on first load and again after navigating back to Home", async ({ page }) => {
    await page.goto("/");
    await expect.poll(() => chartCount(page)).toBe(2);

    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-days").click());
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-home").click());

    await expect.poll(() => chartCount(page)).toBe(2);
  });

  test("another card swapping in leaves the drawn chart alone (#1289)", async ({ page }) => {
    await page.goto("/");
    await expect.poll(() => chartCount(page)).toBe(2);
    const chartId = () =>
      page.evaluate(() => {
        const chart = (window as unknown as { Chart: { getChart(el: Element): { id: number } | undefined } }).Chart;
        return chart.getChart(document.querySelector('[data-testid="home-months-chart"] canvas') as Element)?.id;
      });
    const before = await chartId();

    await withHtmxSwap(page, () =>
      page.evaluate(() => (window as unknown as { htmx: { ajax(verb: string, url: string, target: string): void } }).htmx.ajax("GET", "/api/home/ratio", '[data-testid="home-ratio"] .home-card-body')),
    );
    expect(await chartId()).toBe(before);
  });

  test("has no inline handlers", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("home-months-chart").locator("canvas")).toBeVisible();
    const count = await page.evaluate(
      () =>
        Array.from(document.querySelectorAll('[data-testid="home-page"] *')).filter((el) =>
          ["onclick", "onchange", "onsubmit"].some((attr) => el.hasAttribute(attr)),
        ).length,
    );
    expect(count).toBe(0);
  });
});
