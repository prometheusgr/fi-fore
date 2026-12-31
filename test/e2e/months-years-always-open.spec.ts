import { test, expect } from "./fixtures";
import { completeOnboarding } from "./helpers/test-data";

/**
 * Months and Years are never locked in the nav, whatever the plan contains.
 * Empty-database copy is covered by test/transactions.routes.test.js and
 * test/years.routes.test.js; the worker DB here is shared, so it can't be assumed empty.
 */
test.describe("Months and Years are always open", () => {
  test.beforeEach(async ({ page }) => {
    await page.request.post("/api/test-support/reset-onboarding");
  });

  test.afterEach(async ({ page }) => {
    await completeOnboarding(page);
  });

  for (const [label, url] of [
    ["Trends", /\/api\/month$/],
    ["Outlook", /\/years/],
  ] as const) {
    test(`${label} nav link opens its page with no seeded forecast`, async ({
      page,
    }) => {
      await page.goto("/days");
      await expect(page.locator(".nav-locked")).toHaveCount(0);

      await page
        .locator('[data-testid="nav-bar"]')
        .getByRole("link", { name: label, exact: true })
        .click();

      await expect(page).toHaveURL(url);
      await expect(page.locator('[data-testid="nav-bar"]')).toBeVisible();
      await expect(page.locator("#main .error")).toHaveCount(0);
    });
  }
});
