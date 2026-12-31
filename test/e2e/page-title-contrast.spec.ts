import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #2295: the page title sits on the page, not in the blue bar, so white text can't be read.

const PAGES = ["/home", "/days", "/api/setup", "/api/import"];
const WIDTHS = [1280, 390];
// WCAG AA for normal text.
const MIN_CONTRAST = 4.5;

for (const width of WIDTHS) {
  for (const path of PAGES) {
    test(`the page title on ${path} reads against its background at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await seedOnboardedHousehold(page);
      await page.goto(path);
      const title = page.getByTestId("page-name");
      await expect(title).toBeVisible();

      const contrast = await title.evaluate((el) => {
        const rgb = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
        const luminance = (color: string) => {
          const [r, g, b] = rgb(color).slice(0, 3).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        let behind: Element | null = el;
        while (behind && (rgb(getComputedStyle(behind).backgroundColor)[3] ?? 1) === 0) behind = behind.parentElement;
        const back = luminance(behind ? getComputedStyle(behind).backgroundColor : "rgb(255, 255, 255)");
        const text = luminance(getComputedStyle(el).color);
        return (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
      });
      expect(contrast).toBeGreaterThanOrEqual(MIN_CONTRAST);
    });
  }
}
