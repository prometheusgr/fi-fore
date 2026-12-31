import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

// Mix shows the 50/30/20, so mapping categories to buckets must be reachable (#499).
test("Budget Rules opens from Setup without a feature flag", async ({ page }) => {
  await page.goto("/api/setup");
  await page.waitForLoadState("networkidle");

  await withHtmxSwap(page, () =>
    page.locator("#main").getByRole("link", { name: "Budget Rules" }).click(),
  );

  await expect(page).toHaveURL(/\/budget-rules\/config/);
  await expect(page.locator("#main .error")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 }).or(page.getByRole("heading", { level: 2 })).first()).toBeVisible();
});
