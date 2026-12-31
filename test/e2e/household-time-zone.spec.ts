import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #1343: the household's "today" comes from a time zone on the Setup page (server mode), seeded once from the browser.

test("Setup has no time zone page or field on desktop, which keeps the computer's zone", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/api/setup");

  await expect(page.getByTestId("setup-hub")).toBeVisible();
  await expect(page.getByTestId("setup-link-time-zone")).toHaveCount(0);
  await expect(page.getByLabel("Household time zone")).toHaveCount(0);
});

test.describe("browser seed", () => {
  test.use({ timezoneId: "Asia/Tokyo" });

  test("the browser sends its zone once with the page, not on each step inside the app", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const seeds: string[] = [];
    page.on("request", (req) => {
      if (req.url().endsWith("/api/time-zone/seed")) seeds.push(req.postData() ?? "");
    });

    const firstSeed = page.waitForResponse((resp) => resp.url().endsWith("/api/time-zone/seed"));
    await page.goto("/api/setup");
    expect((await firstSeed).status()).toBe(204);

    await expect(page.getByTestId("setup-hub")).toBeVisible();
    expect(seeds).toEqual(["time_zone=Asia%2FTokyo"]);
  });
});
