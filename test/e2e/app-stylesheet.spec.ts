import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

test.describe("Static app stylesheet (#1696)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("a nav swap carries no shared CSS and the page stays styled", async ({ page }) => {
    await page.goto("/home");
    await expect(page.locator('link[rel="stylesheet"][href="/app.css"]')).toHaveCount(1);

    const [swap] = await Promise.all([
      page.waitForResponse((resp) => resp.url().endsWith("/days") && resp.request().headers()["hx-request"] === "true"),
      page.getByTestId("nav-bar").getByTestId("nav-item-days").click(),
    ]);
    const html = await swap.text();

    expect(html).not.toContain("--page-bg:");
    expect(html).not.toContain(".app-header {");
    await expect(page.locator("h1")).toContainText("Check-in");
    await expect(page.getByTestId("page-container")).toHaveCSS("max-width", "1400px");
    await expect(page.locator('link[rel="stylesheet"][href="/app.css"]')).toHaveCount(1);
  });
});
