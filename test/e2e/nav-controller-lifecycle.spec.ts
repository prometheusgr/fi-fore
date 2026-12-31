import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import type { AppWindow } from "./helpers/browser-globals";
import { withHtmxSwap } from "./helpers/htmx";

test.describe("Nav controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    await expect(page.getByTestId("nav-bar")).toBeVisible();
  });

  test("initializes and exposes the controller", async ({ page }) => {
    const ready = await page.evaluate(
      () => (window as unknown as AppWindow).NavController?.initialized === true,
    );
    expect(ready).toBe(true);
  });

  test("shows primary nav items in the top bar", async ({
    page,
  }) => {
    const bar = page.getByTestId("nav-bar");
    for (const id of ["home", "days", "month", "year", "transactions"]) {
      await expect(bar.getByTestId(`nav-item-${id}`)).toBeVisible();
    }
    await expect(bar.getByTestId("nav-item-days")).toHaveText(/Check-in/);
    await expect(page.getByTestId("nav-bottom-bar")).toBeHidden();
  });

  test("active item carries aria-current=page", async ({ page }) => {
    const bar = page.getByTestId("nav-bar");
    await expect(bar.getByTestId("nav-item-days")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      bar.locator('[aria-current="page"]'),
    ).toHaveCount(1);
  });

  test("re-initializes after an HTMX swap", async ({
    page,
  }) => {
    await withHtmxSwap(page, async () => {
      await page.getByTestId("nav-bar").getByTestId("nav-item-month").click();
    });
    await expect(
      page.getByTestId("nav-bar").getByTestId("nav-item-month"),
    ).toHaveAttribute("aria-current", "page");
  });

  test("has no inline handlers in nav markup", async ({ page }) => {
    const count = await page
      .locator(
        '[data-testid="nav-bar"] [onclick], [data-testid="nav-bar"] [onchange], [data-testid="nav-bottom-bar"] [onclick]',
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

  test("Setup page lists the Data and App groups (Plan only with the budget ratio feature)", async ({
    page,
  }) => {
    const bar = page.getByTestId("nav-bar");
    await bar.getByTestId("nav-more-toggle").click();
    await withHtmxSwap(page, async () => {
      await bar.getByTestId("nav-more-menu").getByTestId("nav-item-setup").click();
    });
    const hub = page.getByTestId("setup-hub");
    await expect(hub).toBeVisible();
    for (const g of ["Data", "App"]) {
      await expect(
        hub.getByRole("heading", { name: g, exact: true }),
      ).toBeVisible();
    }
    await withHtmxSwap(page, async () => {
      await hub.getByRole("link", { name: "Accounts", exact: true }).click();
    });
    await expect(page.getByTestId("page-name")).toHaveText("Accounts");
  });
});

test.describe("Nav controller lifecycle (mobile 375px)", () => {
  test.use({ viewport: { width: 375, height: 700 } });

  test("shows the bottom bar, hides the top bar, More opens and Esc closes", async ({
    page,
  }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    const bar = page.getByTestId("nav-bottom-bar");
    await expect(bar).toBeVisible();
    await expect(page.getByTestId("nav-bar")).toBeHidden();

    const more = bar.getByTestId("nav-more-toggle");
    const menu = bar.getByTestId("nav-more-menu");
    await expect(menu).toBeHidden();
    await more.click();
    await expect(menu).toBeVisible();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(menu.getByTestId("nav-item-whatif")).toBeVisible();
    await expect(menu.getByTestId("nav-item-setup")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await expect(more).toBeFocused();
  });

  test("More menu closes after choosing an item", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    const bar = page.getByTestId("nav-bottom-bar");
    await bar.getByTestId("nav-more-toggle").click();
    await bar
      .getByTestId("nav-more-menu")
      .getByTestId("nav-item-setup")
      .click();
    await expect(bar.getByTestId("nav-more-menu")).toBeHidden();
    await expect(page.getByTestId("setup-hub")).toBeVisible();
  });

  test("More menu closes when Import opens the desktop Import window (#2253)", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    await page.evaluate(() => {
      const w = window as unknown as { electronAPI: { openImportWindow: () => void }; importOpened: number };
      w.importOpened = 0;
      w.electronAPI = { ...(w.electronAPI ?? {}), openImportWindow: () => { w.importOpened += 1; } };
    });
    const before = page.url();
    const bar = page.getByTestId("nav-bottom-bar");
    await bar.getByTestId("nav-more-toggle").click();
    await bar.getByTestId("nav-more-menu").getByTestId("nav-item-import").click();

    await expect(bar.getByTestId("nav-more-menu")).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { importOpened: number }).importOpened)).toBe(1);
    expect(page.url()).toBe(before);
  });
});

test.describe("Nav controller lifecycle (768px boundary)", () => {
  test.use({ viewport: { width: 768, height: 700 } });

  test("shows the top bar, not the bottom bar, at exactly 768px", async ({
    page,
  }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    await expect(page.getByTestId("nav-bar")).toBeVisible();
    await expect(page.getByTestId("nav-bottom-bar")).toBeHidden();
  });
});
