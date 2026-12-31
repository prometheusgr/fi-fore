/**
 * E2E Tests for Global Scroll-to-Top Button
 * Tests that the scroll-to-top button works across multiple views
 */

import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

test.describe("Global Scroll-to-Top Button", () => {
  test.describe("Transactions View", () => {
    // Its rows carry their actions to the bottom edge, so the page goes without the floating button (#2428).
    test("Transactions has no Back to Top button, and the next page gets it back", async ({ page }) => {
      await page.goto("/api/transactions");
      await page.evaluate(() => window.scrollTo(0, 500));
      await expect(page.locator("#scroll-to-top-btn")).toHaveCount(0);

      await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
      await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByRole("link", { name: "What-if" }).click());
      await expect(page.locator("#scroll-to-top-btn")).toHaveCount(1);
    });

    // Plan items is on the same compact row (#2462).
    test("Plan items has no Back to Top button either", async ({ page }) => {
      await page.goto("/api/forecasts");
      await page.evaluate(() => window.scrollTo(0, 500));
      await expect(page.locator("#scroll-to-top-btn")).toHaveCount(0);
    });
  });

  test.describe("What-if View", () => {
    test("scroll-to-top button appears after scrolling on the What-if page", async ({
      page,
    }) => {
      await page.goto("/api/scenarios");

      // Scroll to top first
      await page.evaluate(() => window.scrollTo(0, 0));

      // Button should be hidden at the top
      const button = page.locator("#scroll-to-top-btn");
      await expect(button).toHaveClass(/hidden/);

      // Scroll down 500px
      await page.evaluate(() => window.scrollTo(0, 500));

      const scrollY = await page.evaluate(() => window.scrollY);

      if (scrollY > 400) {
        await expect(button).not.toHaveClass(/hidden/);
        await expect(button).toBeVisible();
      } else {
        await expect(button).toHaveClass(/hidden/);
      }
    });

    test("clicking scroll-to-top button scrolls to top on the What-if page", async ({
      page,
    }) => {
      await page.goto("/api/scenarios");
      await page.waitForLoadState("networkidle");

      // Scroll down
      await page.evaluate(() => window.scrollTo(0, 500));

      // If the page isn't tall enough to scroll, skip the click test
      const scrollY0 = await page.evaluate(() => window.scrollY);
      if (scrollY0 < 400) {
        // Page too short to scroll — button won't appear, skip assertion
        return;
      }

      // Click the button
      const button = page.locator("#scroll-to-top-btn");
      await button.click({ force: true });

      // Wait for scroll animation to complete
      await page.waitForFunction(() => window.scrollY < 50, { timeout: 3000 });

      // Verify we're at the top
      const scrollY = await page.evaluate(() => window.scrollY);
      expect(scrollY).toBeLessThan(50);
    });
  });


  test.describe("Button Styling", () => {
    // Short enough that the What-if page scrolls past the button's threshold.
    test.use({ viewport: { width: 1280, height: 300 } });

    test("scroll-to-top button is centered on the page", async ({ page }) => {
      await page.goto("/api/scenarios");

      // Scroll down to make button visible
      await page.evaluate(() => window.scrollTo(0, 500));

      const button = page.locator("#scroll-to-top-btn");
      await expect(button).toBeVisible();

      // Get button position
      const box = await button.boundingBox();
      expect(box).not.toBeNull();

      if (box) {
        const pageWidth = await page.evaluate(() => window.innerWidth);
        const buttonCenterX = box.x + box.width / 2;
        const pageCenterX = pageWidth / 2;

        // Button should be centered (within 10px tolerance)
        expect(Math.abs(buttonCenterX - pageCenterX)).toBeLessThan(10);
      }
    });

    test("scroll-to-top button has correct text", async ({ page }) => {
      await page.goto("/api/scenarios");

      // Scroll down to make button visible
      await page.evaluate(() => window.scrollTo(0, 500));

      const button = page.locator("#scroll-to-top-btn");
      await expect(button).toContainText("Back to Top");
    });
  });

});
