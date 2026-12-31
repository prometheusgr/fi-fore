import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// #2583: Year's net worth stacks each account under the line, and a picked year lists each account's balance and growth.

const thisYear = new Date().getFullYear();
const lastYear = thisYear + 10;
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function deposit(page: Page, name: string, account_type: string, amount: number): Promise<void> {
  const created = await page.request.post("/api/accounts", { data: { name, account_type } });
  expect(created.ok()).toBeTruthy();
  const txn = await page.request.post("/api/transactions", { data: { date: `${getPreviousMonth()}-02`, account: name, description: "DEPOSIT", amount } });
  expect(txn.ok()).toBeTruthy();
}

async function seedAccounts(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  await deposit(page, "E2E Checking", "cash", 4000);
  await deposit(page, "E2E Savings", "cash", 20000);
  await deposit(page, "E2E Brokerage", "investment", 50000);
  const target_month = getCurrentMonth();
  await createForecast(page, { category: "E2E-SALARY", amount: 5000, frequency: "monthly", target_month });
  await createForecast(page, { category: "E2E-RENT", amount: -4000, frequency: "monthly", target_month });
}

function accounts(page: Page) {
  return page.getByTestId("year-accounts");
}

function shownTable(page: Page) {
  return accounts(page).locator('[data-testid="year-accounts-table"]:visible');
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(widths[0]).toBeLessThanOrEqual(widths[1]);
}

test.describe("Year net worth by account at 1280 (#2583)", () => {
  test.use({ viewport: DESKTOP });

  test("stacks each account under the net worth line, each named in the key", async ({ page }) => {
    await seedAccounts(page);
    await page.goto("/years");

    const chart = page.getByTestId("net-worth-chart");
    await expect(chart.locator("polygon.nw-chart-band")).toHaveCount(3);
    const legend = page.getByTestId("net-worth-legend");
    for (const name of ["Net worth", "E2E Checking", "E2E Savings", "E2E Brokerage"]) await expect(legend).toContainText(name);
  });

  test("lists the last year's accounts first, and a year picked on the chart replaces it", async ({ page }) => {
    await seedAccounts(page);
    await page.goto("/years");

    await expect(accounts(page).getByTestId("year-accounts-year")).toHaveText(`${lastYear}`);
    await expect(shownTable(page)).toHaveCount(1);
    await expect(shownTable(page)).toHaveAttribute("data-year", `${lastYear}`);
    await expect(shownTable(page).getByRole("row", { name: /^E2E Brokerage 7% a year \$[\d,]+ \+\$[\d,]+$/ })).toBeVisible();
    await expect(accounts(page).getByTestId("year-accounts-reading")).toContainText(`In ${lastYear} growth adds`);

    const target = page.locator(`[data-action="pick-year"][data-year="${thisYear + 3}"]`);
    await target.hover();
    await expect(accounts(page).getByTestId("year-accounts-year")).toHaveText(`${thisYear + 3}`);
    await target.click();
    await expect(page.getByRole("radio", { name: `${thisYear + 3}` })).toBeChecked();
    await expect(accounts(page).getByTestId("year-accounts-said")).toContainText(`${thisYear + 3}: net worth $`);
    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + 3}`);
    await expect(page.getByTestId("net-worth-marker")).toHaveAttribute("data-year", `${thisYear + 3}`);

    await page.mouse.move(5, 5);
    await expect(accounts(page).getByTestId("year-accounts-year")).toHaveText(`${thisYear + 3}`);
  });

  test("arrow keys move the picked year along the chart, and ‹ › step it", async ({ page }) => {
    await seedAccounts(page);
    await page.goto("/years");

    const picked = page.locator(`[data-action="pick-year"][data-year="${lastYear}"]`);
    await picked.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(`[data-action="pick-year"][data-year="${lastYear - 1}"]`)).toBeFocused();
    await expect(shownTable(page)).toHaveAttribute("data-year", `${lastYear - 1}`);
    await page.keyboard.press("ArrowDown");
    await expect(shownTable(page)).toHaveAttribute("data-year", `${lastYear}`);
    await page.keyboard.press("ArrowUp");
    await expect(shownTable(page)).toHaveAttribute("data-year", `${lastYear - 1}`);
    await page.keyboard.press("Home");
    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear}`);

    const back = accounts(page).locator('[data-step="-1"]');
    const next = accounts(page).locator('[data-step="1"]');
    await expect(back).toBeDisabled();
    await next.click();
    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + 1}`);
    await expect(next).toHaveAccessibleName(`Show ${thisYear + 2}`);
    await expect(back).toBeEnabled();
  });

  test("keeps working after leaving for What-if and coming back", async ({ page }) => {
    await seedAccounts(page);
    await page.goto("/years");
    await page.getByRole("link", { name: "Compare what-ifs ›" }).click();
    await expect(page).not.toHaveURL(/\/years/);
    await page.goBack();
    await expect(page).toHaveURL(/\/years/);

    await page.locator(`[data-action="pick-year"][data-year="${lastYear}"]`).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(shownTable(page)).toHaveAttribute("data-year", `${lastYear - 1}`);
    await page.locator(`[data-action="pick-year"][data-year="${thisYear + 2}"]`).hover();
    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + 2}`);
    await page.mouse.move(5, 5);
    await expect(shownTable(page)).toHaveAttribute("data-year", `${lastYear - 1}`);
  });

  // The picker option sits over the chart, so a click leaves the mouse resting on a year: its preview shows, by design. A key press leaves the pointer out of it.
  test("keeps working after the range swaps the page", async ({ page }) => {
    await seedAccounts(page);
    await page.goto("/years");
    await withHtmxSwap(page, () => page.getByTestId("period-picker-open").click());
    await withHtmxSwap(page, async () => {
      await page.getByTestId("year-range-5").focus();
      await page.keyboard.press("Enter");
    });

    await expect(accounts(page).getByTestId("year-accounts-year")).toHaveText(`${thisYear + 5}`);
    await accounts(page).locator('[data-step="-1"]').click();
    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + 4}`);
    await accounts(page).locator('[data-step="-1"]').click();
    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + 3}`);
  });

  test("a mouse resting on the chart through the range swap previews the year under it, and leaving returns to the last year", async ({ page }) => {
    await seedAccounts(page);
    await page.goto("/years");
    await withHtmxSwap(page, () => page.getByTestId("period-picker-open").click());
    await withHtmxSwap(page, () => page.getByTestId("year-range-5").click());

    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + 3}`);
    await page.mouse.move(5, 5);
    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + 5}`);
  });
});

test.describe("Year net worth by account at 390 (#2583)", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("reads without side scroll; a tap on the chart picks a year, and ‹ › are full-size targets", async ({ page }) => {
    await seedAccounts(page);
    await page.goto("/years");

    await expect(accounts(page)).toBeVisible();
    await noSidewaysScroll(page);
    const chart = await page.getByTestId("net-worth-chart").boundingBox();
    const detail = await accounts(page).boundingBox();
    expect(detail!.y).toBeGreaterThanOrEqual(chart!.y + chart!.height - 1);

    const fits = await accounts(page).locator(".year-accounts-tables").evaluate((box) => box.scrollWidth <= box.clientWidth);
    expect(fits).toBe(true);

    await page.locator(`[data-action="pick-year"][data-year="${thisYear + 2}"]`).tap();
    await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + 2}`);

    for (const step of ["-1", "1"]) {
      const size = await accounts(page).locator(`[data-step="${step}"]`).boundingBox();
      expect(Math.round(size!.width)).toBeGreaterThanOrEqual(44);
      expect(Math.round(size!.height)).toBeGreaterThanOrEqual(44);
    }
    await noSidewaysScroll(page);
  });

  for (const range of [5, 20] as const) {
    test(`at ${range} years the year targets stay inside the chart and the steppers still step`, async ({ page }) => {
      await seedAccounts(page);
      await page.goto("/years");
      await withHtmxSwap(page, () => page.getByTestId("period-picker-open").click());
      await withHtmxSwap(page, () => page.getByTestId(`year-range-${range}`).click());

      await noSidewaysScroll(page);
      const plot = (await page.locator(".nw-chart-plot").boundingBox())!;
      for (const year of [thisYear, thisYear + range]) {
        const target = (await page.locator(`[data-action="pick-year"][data-year="${year}"]`).boundingBox())!;
        expect(target.x).toBeGreaterThanOrEqual(plot.x - 1);
        expect(target.x + target.width).toBeLessThanOrEqual(plot.x + plot.width + 1);
      }
      await accounts(page).locator('[data-step="-1"]').tap();
      await expect(shownTable(page)).toHaveAttribute("data-year", `${thisYear + range - 1}`);
    });
  }
});
