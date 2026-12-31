import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

test.describe("Brand identity (#1024)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
  });

  test("the page links a same-origin favicon the server serves", async ({ page }) => {
    await page.goto("/days");

    const icon = page.locator('head link[rel="icon"][sizes="16x16"]');
    await expect(icon).toHaveAttribute("href", "/favicon-16.png");
    const response = await page.request.get("/favicon-16.png");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toMatch(/^image\/png/);
  });

  test("the merged nav bar shows the brand: mark, wordmark (#2343)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/days");
    const bar = page.getByTestId("nav-bar");
    const brand = bar.getByTestId("app-bar-brand");

    await expect(brand.locator("img.app-bar-mark")).toBeVisible();
    expect(await brand.locator("img.app-bar-mark").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(brand.getByText("fi-fore", { exact: true })).toBeVisible();
    await expect(page.locator("h1")).toHaveCount(1);
  });

  test("on a phone the bottom bar is visible and the top bar is hidden", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/days");

    await expect(page.getByTestId("nav-bottom-bar")).toBeVisible();
    await expect(page.getByTestId("nav-bar")).toBeHidden();
  });
});
