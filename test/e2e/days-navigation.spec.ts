import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { scrollSettled } from "./helpers/scroll";

/**
 * E2E tests for Days view navigation features
 *
 * These tests verify:
 * - Section tabs (#2336)
 * - Scroll-to-top button behavior
 * - Navigation persistence after HTMX swaps
 *
 * Prerequisites:
 * - App must be running locally (npm run dev)
 * - Test database should have transactions and forecasts
 */

test.describe("Days View - Navigation Features", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    // Navigate to Days view
    await page.goto("/days");
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
  });

  test.describe("Month Navigation", () => {
    test("Previous button navigates to previous month", async ({ page }) => {
      // Get the current month display text
      const currentMonthLabel = page.getByTestId("days-month-label");
      const currentMonthText = await currentMonthLabel.textContent();
      expect(currentMonthText).toBeTruthy();

      // Click the Previous button
      const prevButton = page.getByTestId("days-month-prev");
      await expect(prevButton).toBeVisible();
      await prevButton.click();

      await page.waitForURL(/month=/);

      // Verify the month changed
      const newMonthText = await currentMonthLabel.textContent();
      expect(newMonthText).toBeTruthy();
      expect(newMonthText).not.toBe(currentMonthText);

      // Verify we're still on the Days view
      await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    });

    test("Next button navigates to next month", async ({ page }) => {
      // Get the current month display text
      const currentMonthLabel = page.getByTestId("days-month-label");
      const currentMonthText = await currentMonthLabel.textContent();
      expect(currentMonthText).toBeTruthy();

      // Click the Next button
      const nextButton = page.getByTestId("days-month-next");
      await expect(nextButton).toBeVisible();
      await nextButton.click();

      await page.waitForURL(/month=/);

      // Verify the month changed
      const newMonthText = await currentMonthLabel.textContent();
      expect(newMonthText).toBeTruthy();
      expect(newMonthText).not.toBe(currentMonthText);

      // Verify we're still on the Days view
      await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    });

    test("the month and the tabs share the period row and the page title has no month (#786, #2336, #2374)", async ({
      page,
    }) => {
      const label = page.getByTestId("days-month-header").getByTestId("days-month-label");
      await expect(label).toBeVisible();
      const bar = (await page.getByRole("navigation", { name: "Check-in sections" }).boundingBox())!;
      const box = (await label.boundingBox())!;
      expect(box.x + box.width).toBeLessThan(bar.x);
      expect(box.y).toBeLessThan(bar.y + bar.height);
      expect(box.y + box.height).toBeGreaterThan(bar.y);
      await expect(page.locator("h1")).not.toContainText(/\d{4}/);
    });

    test("stepping a month keeps a tab the URL named (#2336)", async ({ page }) => {
      await page.goto("/days?tab=categories");
      await page.getByTestId("days-month-prev").click();
      await page.waitForURL(/month=\d{4}-\d{2}&tab=categories/);
      await expect(page.getByTestId("days-tab-categories")).toHaveAttribute("aria-current", "page");
      await expect(page.getByTestId("category-view")).toBeVisible();
    });

    test("Current button navigates back to current month", async ({ page }) => {
      // First navigate to a different month
      const prevButton = page.getByTestId("days-month-prev");
      await prevButton.click();
      await page.waitForURL(/month=/);

      // Get the month text after navigating
      const currentMonthLabel = page.getByTestId("days-month-label");
      const previousMonthText = await currentMonthLabel.textContent();

      // Click the Current button (should appear after navigating away)
      const currentButton = page.getByTestId("days-month-current");
      await expect(currentButton).toBeVisible();
      await currentButton.click();

      await page.waitForURL(/\/days$/);

      // Verify the month changed back
      const newMonthText = await currentMonthLabel.textContent();
      expect(newMonthText).toBeTruthy();
      expect(newMonthText).not.toBe(previousMonthText);

      // Verify we're still on the Days view
      await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    });
  });

  test.describe("Section tabs (#2336)", () => {
    test("shows Cash, Needs review, Ratio and Categories and no Jump to bar", async ({ page }) => {
      const tabs = page.getByRole("navigation", { name: "Check-in sections" }).getByRole("link");
      await expect(tabs).toHaveText([/^Cash/, /^Needs review/, /^Ratio/, /^Categories/]);
      await expect(page.locator(".jump-to-nav")).toHaveCount(0);
    });

    test("each tab shows its section alone", async ({ page }) => {
      const sections = {
        cash: page.getByTestId("cash-position-section"),
        review: page.locator("#needs-review-section"),
        ratio: page.getByTestId("days-ratio-card"),
        categories: page.getByTestId("category-view"),
      };
      for (const tab of Object.keys(sections) as (keyof typeof sections)[]) {
        await Promise.all([page.waitForURL(new RegExp(`tab=${tab}`)), page.getByTestId(`days-tab-${tab}`).click()]);
        await expect(page.getByTestId(`days-tab-${tab}`)).toHaveAttribute("aria-current", "page");
        for (const [other, section] of Object.entries(sections)) {
          await expect(section).toHaveCount(other === tab ? 1 : 0);
        }
      }
    });

    test("old category sections are gone (#389)", async ({ page }) => {
      await page.goto("/days?tab=categories");
      await expect(page.getByTestId("category-view")).toBeVisible();
      await expect(page.locator("#category-reconciliation")).toHaveCount(0);
      await expect(page.locator("#recent-activity")).toHaveCount(0);
    });
  });

  test.describe("Scroll-to-Top Button", () => {
    // One section shows at a time (#2336) and the period row replaced the page header (#2374); a short window keeps the page long enough to scroll.
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 300 });
    });

    test("scroll-to-top button is hidden at page top", async ({ page }) => {
      // Ensure we're at the top
      await page.evaluate(() => window.scrollTo(0, 0));

      // Button should exist but be hidden
      const scrollButton = page.locator("#scroll-to-top-btn");
      await expect(scrollButton).toHaveClass(/hidden/);
    });

    test("scroll-to-top button appears after scrolling down", async ({
      page,
    }) => {
      // Scroll down significantly
      await page.evaluate(() => window.scrollTo(0, 500));

      // Button should be visible
      const scrollButton = page.locator("#scroll-to-top-btn");
      await expect(scrollButton).not.toHaveClass(/hidden/);
      await expect(scrollButton).toBeVisible();
    });

    test("scroll-to-top button has correct text", async ({ page }) => {
      // Scroll down to make button visible
      await page.evaluate(() => window.scrollTo(0, 500));

      const scrollButton = page.locator("#scroll-to-top-btn");
      await expect(scrollButton).toContainText("Back to Top");
    });

    test("clicking scroll-to-top button scrolls to overview section", async ({
      page,
    }) => {
      // Scroll to bottom
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });

      // Far enough for the button and a 200px climb; Days lost its check-in strip (#2341), so the page is shorter.
      const initialScroll = await page.evaluate(() => window.scrollY);
      expect(initialScroll).toBeGreaterThan(400);

      // Click the scroll-to-top button
      const scrollButton = page.locator("#scroll-to-top-btn");
      await expect(scrollButton).toBeVisible();
      await scrollButton.click();

      await scrollSettled(page);

      // Verify we scrolled upward significantly
      const finalScroll = await page.evaluate(() => window.scrollY);
      expect(finalScroll).toBeLessThan(initialScroll); // Should have scrolled up

      // The overview section might not be at the very top due to headers/nav
      // Just verify we're much closer to the top than we were
      const scrolledUpBy = initialScroll - finalScroll;
      expect(scrolledUpBy).toBeGreaterThan(200); // Should have scrolled up significantly
    });

    test("scroll-to-top button reappears when scrolling back down", async ({
      page,
    }) => {
      const scrollButton = page.locator("#scroll-to-top-btn");

      // Start at top - button hidden
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(scrollButton).toHaveClass(/hidden/);

      // Scroll down - button appears
      await page.evaluate(() => window.scrollTo(0, 600));
      await expect(scrollButton).not.toHaveClass(/hidden/);

      // Scroll back to top - button hidden
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(scrollButton).toHaveClass(/hidden/);

      // Scroll down again - button reappears
      await page.evaluate(() => window.scrollTo(0, 600));
      await expect(scrollButton).not.toHaveClass(/hidden/);
    });
  });

  test.describe("Navigation Persistence After HTMX", () => {
    test("the tabs persist after month navigation", async ({ page }) => {
      await page.getByTestId("days-month-next").click();
      await page.waitForURL(/month=/);
      await Promise.all([page.waitForURL(/tab=categories/), page.getByTestId("days-tab-categories").click()]);
      await expect(page.getByTestId("category-view")).toBeVisible();
    });

    test("scroll-to-top button persists after month navigation", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 300 });
      // Scroll down to make button visible
      await page.evaluate(() => window.scrollTo(0, 600));

      const scrollButton = page.locator("#scroll-to-top-btn");
      await expect(scrollButton).toBeVisible();

      // Navigate to next month
      const nextMonthBtn = page.getByTestId("days-month-next");
      await nextMonthBtn.click();
      await page.waitForURL(/month=/);

      // Scroll down again
      await page.evaluate(() => window.scrollTo(0, 600));

      // Verify scroll position before clicking
      const initialScroll = await page.evaluate(() => window.scrollY);
      expect(initialScroll).toBeGreaterThan(400);

      // Button should still be visible and functional
      await expect(scrollButton).toBeVisible();
      await scrollButton.click();
      await scrollSettled(page);

      // Verify it scrolled to top
      const finalScroll = await page.evaluate(() => window.scrollY);
      expect(finalScroll).toBeLessThan(400); // Account for sticky nav
    });
  });

  test.describe("Mobile Responsiveness", () => {
    test("tabs work on a phone viewport", async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 667 });
      await Promise.all([page.waitForURL(/tab=review/), page.getByTestId("days-tab-review").click()]);
      await expect(page.locator("#needs-review-section")).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test("scroll-to-top button works on mobile viewport", async ({ page }) => {
      // Set mobile viewport
      await page.setViewportSize({ width: 375, height: 667 });

      // Scroll down
      await page.evaluate(() => window.scrollTo(0, 600));

      // Verify button is visible and clickable
      const scrollButton = page.locator("#scroll-to-top-btn");
      await expect(scrollButton).toBeVisible();

      await scrollButton.click();
      await scrollSettled(page);

      // Verify scrolled close to top. Sticky nav can keep section top slightly above viewport.
      const scrollY = await page.evaluate(() => window.scrollY);
      expect(scrollY).toBeLessThan(200);
    });
  });
});
