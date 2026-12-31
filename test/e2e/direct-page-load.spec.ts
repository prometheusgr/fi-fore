import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import type { AppWindow } from "./helpers/browser-globals";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";

test.describe("Direct load of page routes (#309)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  for (const url of ["/api/transactions", "/api/forecasts"]) {
    test(`${url} reload boots a wired page and nav swaps via HTMX`, async ({
      page,
    }) => {
      await page.goto(url);
      await page.reload();
      await expect(page.locator(".nav-bar")).toBeVisible();
      expect(await page.evaluate(() => typeof (window as unknown as AppWindow).htmx)).toBe("object");

      const swap = page.waitForResponse(
        (resp) =>
          resp.url().endsWith("/days") &&
          resp.request().headers()["hx-request"] === "true",
      );
      await page
        .locator(".nav-bar")
        .getByRole("link", { name: "Check-in", exact: true })
        .click();
      await swap;
      await expect(page).toHaveURL(/\/days$/);
      await expect(page.locator(".nav-bar")).toHaveCount(1);
    });
  }

  test("tab title names the page on direct load and after HTMX nav (#326)", async ({ page }) => {
    await page.goto("/api/forecasts");
    await expect(page).toHaveTitle("Plan items - fi-fore");

    await withHtmxSwap(page, async () => {
      await page.locator(".nav-bar").getByRole("link", { name: "Check-in", exact: true }).click();
    });
    await expect(page).toHaveURL(/\/days$/);
    await expect(page).toHaveTitle("Check-in - fi-fore");
  });

  test("Back after an htmx history cache miss keeps a working #main", async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/");
    await expect(page.locator(".nav-bar")).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as AppWindow).htmx.config.historyCacheSize = 0;
      localStorage.removeItem("htmx-history-cache");
    });
    const nav = page.locator(".nav-bar");
    await withHtmxSwap(page, async () => {
      await nav.getByRole("link", { name: "Check-in", exact: true }).click();
    });
    await expect(page).toHaveURL(/\/days$/);
    await withHtmxSwap(page, async () => {
      await nav.getByRole("link", { name: "Trends", exact: true }).click();
    });
    await expect(page).not.toHaveURL(/\/days$/);

    const restore = page.waitForResponse(
      (resp) => resp.request().headers()["hx-history-restore-request"] === "true",
    );
    await page.goBack();
    await restore;
    await expect(page).toHaveURL(/\/days$/);
    await expect(page.locator("#main")).toHaveCount(1);
    await expect(page.locator(".nav-bar")).toHaveCount(1);

    await withHtmxSwap(page, async () => {
      await page.locator(".nav-bar").getByRole("link", { name: "Trends", exact: true }).click();
    });
    await expect(page).not.toHaveURL(/\/days$/);
    await expect(page.locator("#main")).toHaveCount(1);
  });
});
