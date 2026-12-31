import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// #2485 (Year: one long-view page with the split by year beside a plan-only chart, Y2) at 1280 and 390.

const thisYear = new Date().getFullYear();

async function seedPlan(page: Page, monthlyIncome = 5000, monthlyExpenses = 4300): Promise<void> {
  await seedOnboardedHousehold(page);
  const target_month = getCurrentMonth();
  await createForecast(page, { category: "E2E-SALARY", amount: monthlyIncome, frequency: "monthly", target_month });
  await createForecast(page, { category: "E2E-RENT", amount: -monthlyExpenses, frequency: "monthly", target_month });
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(widths[0]).toBeLessThanOrEqual(widths[1]);
}

async function box(page: Page, testId: string) {
  const found = await page.getByTestId(testId).boundingBox();
  expect(found, testId).not.toBeNull();
  return found!;
}

async function pickRange(page: Page, range: 5 | 10 | 20): Promise<void> {
  await page.getByTestId("period-picker-open").click();
  const option = page.getByTestId(`year-range-${range}`);
  await expect(option).toBeVisible();
  await withHtmxSwap(page, () => option.click());
}

test.describe("Year at 1280", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("one page with no lenses: the plan's net worth with the split by year beside it, its reading line and what the plan includes", async ({ page }) => {
    await seedPlan(page);
    await page.goto("/years");

    await expect(page).toHaveTitle(/^Outlook/);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByTestId("period-label")).toHaveText(`${thisYear} to ${thisYear + 10}`);
    await expect(page.locator('[data-testid^="lens-"]')).toHaveCount(0);
    await expect(page.locator(".scenario-toggle")).toHaveCount(0);
    await expect(page.getByTestId("net-worth-chart")).toContainText(`Net worth on the plan, ${thisYear} to ${thisYear + 10}`);
    await expect(page.getByTestId("year-split-reading")).toContainText(/50\/30\/20|standard/);
    await expect(page.getByTestId("year-includes")).toHaveText("No what-ifs in the plan · Compare what-ifs ›");

    const chart = await box(page, "net-worth-chart");
    const split = await box(page, "year-split");
    expect(split.x).toBeGreaterThanOrEqual(chart.x + chart.width - 1);
    expect(split.y).toBeLessThan(chart.y + chart.height);
  });

  test("this year is open with its answer line, and a later year opens to its months", async ({ page }) => {
    await seedPlan(page);
    await page.goto("/years");

    const current = page.locator(`[data-testid="year-row"][data-year="${thisYear}"]`);
    await expect(current.getByTestId("year-answer")).toContainText(`${thisYear} ends`);
    await expect(current.getByTestId("year-month").first()).toBeVisible();

    const next = page.locator(`[data-testid="year-row"][data-year="${thisYear + 1}"]`);
    await expect(next.getByTestId("year-months")).toBeHidden();
    await Promise.all([
      page.waitForResponse((res) => res.url().includes(`/years/months?year=${thisYear + 1}`)),
      next.getByRole("button", { name: new RegExp(`${thisYear + 1}`) }).click(),
    ]);
    await expect(next.getByTestId("year-month")).toHaveCount(12);
    await expect(next.getByTestId("year-months")).toContainText(`Today's plan for ${thisYear + 1}'s months`);
  });

  test("an assumption chip edits in place and the chart and split refresh", async ({ page }) => {
    await seedPlan(page);
    await page.goto("/years");
    const chip = page.getByTestId("year-chip-income_growth_rate");
    const reading = await page.getByTestId("year-split-reading").innerText();
    const chart = await page.getByTestId("net-worth-chart").innerHTML();

    await chip.getByRole("button", { name: /Income/ }).click();
    await chip.getByLabel("Income grows").fill("6");
    await withHtmxSwap(page, () => chip.getByRole("button", { name: "Save" }).click());

    await expect(page).toHaveURL(/\/years$/);
    await expect(page.getByTestId("year-chip-income_growth_rate")).toContainText("+6% a year");
    await expect(page.getByTestId("year-chip-income_growth_rate").getByRole("button", { name: /Income/ })).toBeFocused();
    expect(await page.getByTestId("net-worth-chart").innerHTML()).not.toEqual(chart);
    expect(await page.getByTestId("year-split-reading").innerText()).not.toEqual(reading);
  });

  test("the range chip picks 5, 10 or 20 years and Where Savings leads follows it", async ({ page }) => {
    await seedPlan(page);
    await page.goto("/years");
    await expect(page.getByTestId("year-savings-leads")).toContainText("saving 14% today");
    await expect(page.getByTestId("year-savings-leads")).toContainText(`by ${thisYear + 10}`);

    await pickRange(page, 5);

    await expect(page.getByTestId("period-label")).toHaveText(`${thisYear} to ${thisYear + 5}`);
    await expect(page.getByTestId("year-row")).toHaveCount(6);
    await expect(page.getByTestId("year-savings-leads")).toContainText(`by ${thisYear + 5}`);
    await page.reload();
    await expect(page.getByTestId("period-label")).toHaveText(`${thisYear} to ${thisYear + 5}`);
  });

  test("old Year lenses and Projection Settings land on the page", async ({ page }) => {
    await seedPlan(page);
    for (const url of ["/years?lens=charges", `/years?lens=mix&year=${thisYear}`, "/years?lens=cash&range=20", "/api/settings/projection"]) {
      await page.goto(url);
      await expect(page, url).toHaveURL(/\/years$|\/years\?year=\d{4}$/);
      await expect(page.getByTestId("year-page")).toBeVisible();
    }
  });
});

test.describe("Year at 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("reads without side scroll, the split right under the chart and this year open", async ({ page }) => {
    await seedPlan(page);
    await page.goto("/years");

    await expect(page.getByTestId("year-answer")).toBeVisible();
    const chart = await box(page, "net-worth-chart");
    const split = await box(page, "year-split");
    expect(split.y).toBeGreaterThanOrEqual(chart.y + chart.height - 1);
    await expect(page.getByTestId("year-split-reading")).toBeVisible();
    await noSidewaysScroll(page);

    await page.getByTestId("year-chip-inflation_rate").getByRole("button", { name: /Spending/ }).click();
    await expect(page.getByTestId("year-chip-inflation_rate").getByLabel("Spending grows")).toBeVisible();
    await noSidewaysScroll(page);
  });
});

test.describe("Outlook to Trends to Check-in (#2629)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("a year opens Trends on its twelve months, and a month heading opens Check-in on that month", async ({ page }) => {
    await seedPlan(page);
    await page.goto("/years");
    const next = page.locator(`[data-testid="year-row"][data-year="${thisYear + 1}"]`);
    await Promise.all([
      page.waitForResponse((res) => res.url().includes(`/years/months?year=${thisYear + 1}`)),
      next.getByRole("button", { name: new RegExp(`${thisYear + 1}`) }).click(),
    ]);
    await withHtmxSwap(page, () => next.getByTestId("year-trends-link").click());
    await expect(page).toHaveURL(new RegExp(`/api/month\\?year=${thisYear + 1}$`));
    const links = page.getByTestId("month-col-link");
    await expect(links).toHaveCount(12);
    await expect(links.first()).toHaveAttribute("href", `/days?month=${thisYear + 1}-01`);
    await withHtmxSwap(page, () => links.nth(2).click());
    await expect(page).toHaveURL(new RegExp(`/days\\?month=${thisYear + 1}-03$`));
  });
});
