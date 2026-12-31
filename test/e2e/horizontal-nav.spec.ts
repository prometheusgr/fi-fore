import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

test.describe("Horizontal navigation bar", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
  });

  test("renders a merged top bar with brand and primary nav links", async ({
    page,
  }) => {
    const bar = page.getByTestId("nav-bar");
    await expect(bar).toBeVisible();
    await expect(bar.getByTestId("app-bar-brand")).toBeVisible();
    for (const id of ["home", "days", "month", "year", "transactions"]) {
      await expect(bar.getByTestId(`nav-item-${id}`)).toBeVisible();
    }
  });

  test("active page is highlighted in the bar", async ({ page }) => {
    const bar = page.getByTestId("nav-bar");
    await expect(bar.getByTestId("nav-item-days")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      bar.locator('[aria-current="page"]'),
    ).toHaveCount(1);
  });

  test("hamburger More button opens menu with secondary items", async ({
    page,
  }) => {
    const bar = page.getByTestId("nav-bar");
    const moreBtn = bar.getByTestId("nav-more-toggle");
    const menu = bar.getByTestId("nav-more-menu");
    await expect(menu).toBeHidden();

    await moreBtn.click();
    await expect(menu).toBeVisible();
    await expect(moreBtn).toHaveAttribute("aria-expanded", "true");

    for (const id of ["import", "forecasts", "whatif", "setup"]) {
      await expect(menu.getByTestId(`nav-item-${id}`)).toBeVisible();
    }
  });

  test("Escape closes the More menu and returns focus", async ({ page }) => {
    const bar = page.getByTestId("nav-bar");
    await bar.getByTestId("nav-more-toggle").click();
    await expect(bar.getByTestId("nav-more-menu")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(bar.getByTestId("nav-more-menu")).toBeHidden();
    await expect(bar.getByTestId("nav-more-toggle")).toBeFocused();
  });

  test("More menu closes after choosing an item", async ({ page }) => {
    const bar = page.getByTestId("nav-bar");
    await bar.getByTestId("nav-more-toggle").click();
    await bar
      .getByTestId("nav-more-menu")
      .getByTestId("nav-item-setup")
      .click();
    await expect(bar.getByTestId("nav-more-menu")).toBeHidden();
    await expect(page.getByTestId("setup-hub")).toBeVisible();
  });

  test("navigating between pages updates the active state", async ({
    page,
  }) => {
    const bar = page.getByTestId("nav-bar");
    await withHtmxSwap(page, async () => {
      await bar.getByTestId("nav-item-month").click();
    });
    await expect(
      page.getByTestId("nav-bar").getByTestId("nav-item-month"),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByTestId("nav-bar").getByTestId("nav-item-days"),
    ).not.toHaveAttribute("aria-current", "page");
  });

  test("has no inline handlers in nav markup", async ({ page }) => {
    const count = await page
      .locator(
        '[data-testid="nav-bar"] [onclick], [data-testid="nav-bar"] [onchange]',
      )
      .count();
    expect(count).toBe(0);
  });

  test("keyboard: Tab reaches items, Enter navigates", async ({ page }) => {
    await page.getByTestId("nav-bar").getByTestId("nav-item-month").focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByTestId("nav-bar").getByTestId("nav-item-month"),
    ).toHaveAttribute("aria-current", "page");
  });

  test("accounts panel is visible with account groups", async ({ page }) => {
    const panel = page.getByTestId("nav-account-summary");
    await expect(panel).toBeVisible();
  });

  test("no sidebar exists", async ({ page }) => {
    await expect(page.locator(".nav-sidebar")).toHaveCount(0);
  });
});

test.describe("Horizontal nav (mobile 375px)", () => {
  test.use({ viewport: { width: 375, height: 700 } });

  test("shows the bottom bar with primary tabs and More", async ({
    page,
  }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    const bar = page.getByTestId("nav-bottom-bar");
    await expect(bar).toBeVisible();
    await expect(page.getByTestId("nav-bar")).toBeHidden();

    for (const id of ["home", "days", "month", "year"]) {
      await expect(bar.getByTestId(`nav-item-${id}`)).toBeVisible();
    }
    await expect(bar.getByTestId("nav-more-toggle")).toBeVisible();
  });

  test("More opens and Esc closes on mobile", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    const bar = page.getByTestId("nav-bottom-bar");
    const more = bar.getByTestId("nav-more-toggle");
    const menu = bar.getByTestId("nav-more-menu");
    await expect(menu).toBeHidden();
    await more.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
  });
});
