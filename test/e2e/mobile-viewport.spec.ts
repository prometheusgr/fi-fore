import { test, expect } from "./fixtures";

// #2587: the app shell tells a phone to lay out at the device width, not a 980px desktop canvas.

const PHONE = { width: 390, height: 844 };

test.describe("App shell on a real phone (#2587)", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  test("lays out at the device width, not 980px", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("nav-bottom-bar")).toBeVisible();

    const layoutWidth = await page.evaluate(() => document.documentElement.clientWidth);
    expect(layoutWidth).toBe(PHONE.width);
  });
});
