import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

test.describe("Navigation destinations", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/");
    await page.waitForLoadState("networkidle");
  });

  test.describe("Import in the More menu (#2253)", () => {
    test("Import sits in the More menu and opens the Import hub, highlighted", async ({ page }) => {
      const bar = page.getByTestId("nav-bar");
      await bar.getByTestId("nav-more-toggle").click();
      const menu = bar.getByTestId("nav-more-menu");
      await expect(menu.getByTestId("nav-item-import")).toBeVisible();

      await menu.getByTestId("nav-item-import").click();
      await page.waitForURL("**/api/import");
      await expect(menu.getByTestId("nav-item-import")).toHaveAttribute("aria-current", "page");
      await expect(bar.getByTestId("nav-item-days")).not.toHaveAttribute("aria-current", "page");
      await expect(page.locator(".secondary-nav")).toHaveCount(0);
    });

    test("Days shows no sub-nav above the month header", async ({ page }) => {
      await page.goto("/days");
      await expect(page.getByTestId("nav-bar").getByTestId("nav-item-days")).toHaveAttribute("aria-current", "page");
      await expect(page.locator(".secondary-nav")).toHaveCount(0);
    });

    test("on a phone, Import sits under More", async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto("/api/import");
      await page.waitForLoadState("networkidle");

      await expect(page.getByTestId("nav-bottom-bar").getByTestId("nav-more-toggle")).toHaveClass(/active/);
      await page.getByTestId("nav-bottom-bar").getByTestId("nav-more-toggle").click();
      const menu = page.getByTestId("nav-bottom-bar").getByTestId("nav-more-menu");
      await expect(menu.getByTestId("nav-item-import")).toBeVisible();
    });
  });

  test.describe("Transactions in the top bar (#1565)", () => {
    test("one click from Home opens Transactions, highlighted in the bar, with no Days sub-nav", async ({ page }) => {
      const bar = page.getByTestId("nav-bar");
      const item = bar.getByTestId("nav-item-transactions");
      await expect(item).toBeVisible();

      await item.click();
      await page.waitForURL("**/api/transactions");
      await expect(bar.getByTestId("nav-item-transactions")).toHaveAttribute("aria-current", "page");
      await expect(bar.getByTestId("nav-item-days")).not.toHaveAttribute("aria-current", "page");
      await expect(page.locator(".secondary-nav")).toHaveCount(0);
    });

    test("on a phone, Transactions sits under More and lights it", async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto("/api/transactions");
      await page.waitForLoadState("networkidle");

      await expect(page.getByTestId("nav-bottom-bar").getByTestId("nav-more-toggle")).toHaveClass(/active/);
      await page.getByTestId("nav-bottom-bar").getByTestId("nav-more-toggle").click();
      await expect(page.getByTestId("nav-bottom-bar").getByTestId("nav-more-menu").getByTestId("nav-item-transactions")).toBeVisible();
    });
  });
});
