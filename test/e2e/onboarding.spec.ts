import { test, expect } from "./fixtures";
import { completeOnboarding } from "./helpers/test-data";

// #586: no guided/unlocked mode choice; everyone gets one getting-started checklist they can dismiss.
test.describe("Onboarding without a mode choice (#586)", () => {
  test.beforeEach(async ({ page }) => {
    await page.request.post("/api/test-support/reset-onboarding");
    await completeOnboarding(page);
  });

  test("an old /onboarding link lands on Home with the checklist, never an unlock", async ({ page }) => {
    await page.goto("/onboarding");
    await page.waitForURL(/\/home/);

    await expect(page.locator(".getting-started-panel")).toBeVisible();
    await expect(page.locator("#main")).not.toContainText(/unlock/i);
    await expect(page.getByTestId("choose-guided")).toHaveCount(0);
  });

  test("the checklist can be dismissed and stays gone", async ({ page }) => {
    await page.goto("/home");
    await page.getByTestId("dismiss-guide").click();
    await expect(page.locator(".getting-started-panel")).toHaveCount(0);

    await page.goto("/home");
    await expect(page.locator(".getting-started-panel")).toHaveCount(0);
  });
});
