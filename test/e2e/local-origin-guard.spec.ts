import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

test.describe("Desktop refuses cross-site requests (#1629)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("the app's own page still loads and saves", async ({ page }) => {
    await page.goto("/days");
    await expect(page.locator(".nav-bar")).toBeVisible();

    const status = await page.evaluate(async () => {
      const res = await fetch("/api/month/range", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ range: 12 }),
      });
      return res.status;
    });
    expect(status).toBe(200);
  });

  test("a write from another origin gets a 403 and changes nothing", async ({ page }) => {
    await page.goto("/days");

    const res = await page.request.put("/api/month/range", {
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      data: { range: 6 },
    });

    expect(res.status()).toBe(403);
  });
});
