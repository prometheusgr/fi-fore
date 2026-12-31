import { test, expect, type Page } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";

async function expectPageChromeStyled(page: Page) {
  await expect(page.getByTestId("page-container")).toHaveCSS("max-width", "1400px");
  await expect(page.getByTestId("page-name")).toHaveCSS("font-size", "24px");
  const nav = page.getByTestId("nav-bar");
  await expect(nav).toHaveCSS("display", "flex");
  const navLinks = nav.locator(":scope > a.nav-item");
  expect(await navLinks.count()).toBeGreaterThan(0);
}

test.describe("Page header and navigation keep their styles (#483)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("after loading / and after HTMX nav to Month and Days", async ({ page }) => {
    await gotoAndWaitForHtmxSettle(page, "/");
    await expectPageChromeStyled(page);

    for (const [name, title, path] of [
      ["Trends", "Trends", "/api/month"],
      ["Check-in", "Check-in", "/days"],
    ] as const) {
      await withHtmxSwap(page, async () => {
        await page.getByTestId("nav-bar").getByRole("link", { name, exact: true }).click();
      });
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page).toHaveTitle(`${title} - fi-fore`);
      await expect(page.getByTestId("nav-bar").locator("a.active")).toHaveText(name);
      await expect(page.locator("#main > title")).toHaveCount(0); // #414
      await expectPageChromeStyled(page);
    }
  });

  test("after a direct load of a page route", async ({ page }) => {
    await page.goto("/api/forecasts");
    await expect(page).toHaveTitle("Plan items - fi-fore");
    await expectPageChromeStyled(page);
  });
});
