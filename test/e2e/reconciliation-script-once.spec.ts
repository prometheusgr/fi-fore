import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";

import { createCategory, createForecast, deleteForecast, seedOnboardedHousehold } from "./helpers/test-data";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";

test.describe("reconciliation-controller.js loads once per document (#301)", () => {
  // Months stays locked until an income forecast exists; don't rely on what other specs left in this worker's DB.
  let incomeForecastId: number;
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    const category = `E2E-Income-${Date.now()}`;
    await createCategory(page, category);
    incomeForecastId = (
      await createForecast(page, { category, amount: 1000, frequency: "monthly" })
    ).id;
  });
  test.afterEach(async ({ page }) => {
    await deleteForecast(page, incomeForecastId);
  });

  test("swapping to Days twice requests /reconciliation-controller.js at most once", async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/reconciliation-controller.js") requests.push(req.url());
    });

    await gotoAndWaitForHtmxSettle(page, "/");
    await expect(page.locator(".nav-bar")).toBeVisible();

    const nav = page.locator(".nav-bar");
    for (const name of ["Trends", "Check-in", "Trends", "Check-in"]) {
      const link = nav.getByRole("link", { name, exact: true });
      const href = (await link.getAttribute("href"))!;
      await withHtmxSwap(page, async () => {
        await link.click();
      });
      await expect(page).toHaveURL((url) => url.pathname === href);
      await expect(page.locator(".nav-bar .active", { hasText: name })).toBeVisible();
    }
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    expect(await page.evaluate(() => typeof (window as unknown as AppWindow).ReconciliationController)).toBe("object");

    expect(requests).toHaveLength(1);
  });

  for (const cacheMiss of [false, true]) {
  test(`Back to Check-in re-initializes the reconciliation controller (cache ${cacheMiss ? "miss" : "hit"})`, async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/");
    await expect(page.locator(".nav-bar")).toBeVisible();
    if (cacheMiss) {
      await page.evaluate(() => {
        (window as unknown as AppWindow).htmx.config.historyCacheSize = 0;
        localStorage.removeItem("htmx-history-cache");
      });
    }
    const nav = page.locator(".nav-bar");
    await withHtmxSwap(page, async () => {
      await nav.getByRole("link", { name: "Check-in", exact: true }).click();
    });
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    await withHtmxSwap(page, async () => {
      await nav.getByRole("link", { name: "Trends", exact: true }).click();
    });
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toHaveCount(0);

    const before = await page.evaluate(() => (window as unknown as AppWindow).ReconciliationController.initCount);
    const reloads: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/onboarding/landing") reloads.push(request.url());
    });
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    // The restored page keeps no boot trigger that would load the landing page over it (#2444).
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(reloads).toEqual([]);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as AppWindow).ReconciliationController.initCount))
      .toBeGreaterThan(before);
  });
}
});
