import { test, expect, type Page } from "./fixtures";
import { seedOnboardedHousehold, getCurrentMonth } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

const HORIZON = [
  { url: "/days", name: "Check-in", title: "Check-in", chip: "days-month-label", tabs: "Check-in sections" },
] as const;

const OTHERS = [
  { url: "/api/month", name: "Trends", title: "Trends" },
  { url: "/years", name: "Outlook", title: "Outlook" },
  { url: "/api/transactions", name: "Transactions", title: "Transactions" },
  { url: "/home", name: "Home", title: "Home" },
] as const;

async function expectPageHeading(page: Page, name: string, title: string): Promise<void> {
  await expect(page).toHaveTitle(`${title} - fi-fore`);
  await expect(page.getByTestId("app-header")).toHaveCount(0);
  await expect(page.locator("h1")).toHaveCount(1);
  const heading = page.getByTestId("page-name");
  await expect(heading).toBeVisible();
  expect(await heading.evaluate((el) => (el.firstChild?.textContent ?? "").trim())).toBe(name);
}

async function box(page: Page, locator: ReturnType<Page["locator"]>) {
  await expect(locator).toBeVisible();
  return (await locator.boundingBox())!;
}

async function expectNothingCut(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const width = page.viewportSize()!.width;
  for (const el of await page.locator("[data-testid='page-name'], .period-row-period a, .period-row-period button").all()) {
    if (!(await el.isVisible())) continue;
    const b = (await el.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(width);
  }
}

test.describe("Page header K3: fi-fore / Page, period and tabs on one row (#2374)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  for (const target of [...HORIZON, ...OTHERS]) {
    test(`${target.title}: the app bar names the page, the one h1, no header under it`, async ({ page }) => {
      await page.goto(target.url);
      await expectPageHeading(page, target.name, target.title);
    });
  }

  for (const target of HORIZON) {
    test(`${target.title}: the period and the tabs sit on one row at desktop width`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(target.url);
      const chip = await box(page, page.getByTestId(target.chip));
      const tabs = await box(page, page.getByRole("navigation", { name: target.tabs }));
      expect(chip.y, "chip starts above the tabs' bottom").toBeLessThan(tabs.y + tabs.height);
      expect(tabs.y, "tabs start above the chip's bottom").toBeLessThan(chip.y + chip.height);
      expect(tabs.x).toBeGreaterThan(chip.x + chip.width);
    });
  }

  test("under about 1000px the tabs drop to their own line under the period", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto("/days");
    const chip = await box(page, page.getByTestId("days-month-label"));
    const tabs = await box(page, page.getByRole("navigation", { name: "Check-in sections" }));
    expect(tabs.y).toBeGreaterThanOrEqual(chip.y + chip.height);
  });

  test("Home shows the month and its words with no steppers or tabs", async ({ page }) => {
    await page.goto("/home");
    await expect(page.getByTestId("home-period-label")).toBeVisible();
    await expect(page.getByTestId("home-period-relative")).toHaveText(/^This month · day \d+ of \d+$/);
    await expect(page.locator(".period-row .period-step")).toHaveCount(0);
    await expect(page.locator(".period-row-tabs")).toHaveCount(0);
  });

  test("Month › How it adds up's chip opens the month picker for that page", async ({ page }) => {
    await page.goto(`/api/month/mix?month=${getCurrentMonth()}`);
    const loaded = page.waitForResponse((r) => r.url().includes("/days/month-picker") && r.url().includes("lens=mix"));
    await page.getByTestId("period-picker-open").click();
    await loaded;
    await expect(page.getByTestId("days-month-picker")).toBeVisible();
    await expect(page.getByTestId("days-month-picker-body")).not.toContainText("Loading");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("days-month-picker")).toBeHidden();
    await expect(page.getByTestId("period-picker-open")).toBeFocused();
  });

  test("an htmx swap to Month keeps one h1", async ({ page }) => {
    await page.goto("/days");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByRole("link", { name: "Trends", exact: true }).click());
    await expectPageHeading(page, "Trends", "Trends");
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 360, height: 800 } });

    for (const target of [...HORIZON, OTHERS[2]]) {
      test(`${target.title}: the row wraps, the tabs scroll sideways, nothing is cut`, async ({ page }) => {
        await page.goto(target.url);
        await expectPageHeading(page, target.name, target.title);
        await expectNothingCut(page);
        if ("tabs" in target) {
          await expect(page.getByRole("navigation", { name: target.tabs })).toHaveCSS("overflow-x", "auto");
        }
      });
    }
  });
});
