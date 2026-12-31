import { test, expect } from "./fixtures";

// #1027: first run offers the sample; a banner marks every page while it is open.

test.describe("Explore with a sample household from first run (#1027)", () => {
  test("first run → sample → banner on Days and Month → Start with my own data → first run", async ({ page }) => {
    await page.goto("/days");
    await expect(page).toHaveURL(/\/first-run/);
    const tagline = page.getByRole("heading", { level: 1, name: "Your money plan for tomorrow, checked against today." });
    await expect(tagline).toBeVisible();

    await page.getByRole("button", { name: "Explore the sample" }).click();
    await expect(page).toHaveURL(/\/days\?tab=ratio$/);
    const banner = page.getByTestId("sample-banner");
    await expect(banner).toContainText("Sample household: nothing here is real");

    await page.goto("/months");
    await expect(page.getByTestId("sample-banner")).toBeVisible();

    await page.getByRole("button", { name: "Start with my own data" }).click();
    await expect(page).toHaveURL(/\/first-run/);
    await expect(tagline).toBeVisible();
    await expect(page.getByTestId("sample-banner")).toHaveCount(0);

    const transactions = await (await page.request.get("/api/transactions")).text();
    expect(transactions).not.toContain("Payroll Deposit");
  });
});
