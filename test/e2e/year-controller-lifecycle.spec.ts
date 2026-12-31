import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// #2485: public/year-controller.js drives the range, the assumption chips and the year rows, and re-binds after htmx swaps.

const thisYear = new Date().getFullYear();
const ROOT = '[data-controller="year"]';

async function seedYear(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const target_month = getCurrentMonth();
  await createForecast(page, { category: "E2E-SALARY", amount: 5000, frequency: "monthly", target_month });
  await createForecast(page, { category: "E2E-RENT", amount: -3000, frequency: "monthly", target_month });
}

async function pickRange(page: Page, range: 5 | 10 | 20): Promise<void> {
  await page.getByTestId("period-picker-open").click();
  await withHtmxSwap(page, () => page.getByTestId(`year-range-${range}`).click());
}

function row(page: Page, year: number) {
  return page.locator(`[data-testid="year-row"][data-year="${year}"]`);
}

// One click on the row toggles it once: a double-bound controller would open and shut it again.
async function expectYearToggles(page: Page, year: number): Promise<void> {
  const toggle = row(page, year).getByRole("button", { name: new RegExp(`${year}`) });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(row(page, year).getByTestId("year-month").first()).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(row(page, year).getByTestId("year-months")).toBeHidden();
}

async function expectChipOpensAndCancels(page: Page): Promise<void> {
  const chip = page.getByTestId("year-chip-investment_growth_rate");
  const show = chip.getByRole("button", { name: /Investments/ });
  await show.click();
  await expect(chip.getByLabel("Investment accounts grow, by default")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chip.getByLabel("Investment accounts grow, by default")).toBeHidden();
  await expect(show).toBeFocused();
  await show.click();
  await chip.getByRole("button", { name: "Cancel" }).click();
  await expect(chip.getByLabel("Investment accounts grow, by default")).toBeHidden();
}

test.describe("Year - controller lifecycle", () => {
  test("has no inline handlers", async ({ page }) => {
    await seedYear(page);
    await page.goto("/years");
    await expect(page.locator(ROOT)).toHaveAttribute("data-bound", "true");
    const count = await page.evaluate(
      (selector) =>
        [...document.querySelectorAll(`${selector}, ${selector} *`)].filter((el) =>
          ["onclick", "onchange", "onsubmit", "onkeydown"].some((attr) => el.hasAttribute(attr)),
        ).length,
      ROOT,
    );
    expect(count).toBe(0);
  });

  test("chips and year rows work on load and again after a range swap", async ({ page }) => {
    await seedYear(page);
    await page.goto("/years");
    await expectChipOpensAndCancels(page);
    await expectYearToggles(page, thisYear + 1);

    await pickRange(page, 5);
    await expect(page.getByTestId("year-row")).toHaveCount(6);
    await expectChipOpensAndCancels(page);
    await expectYearToggles(page, thisYear + 2);
  });

  test("a saved chip swaps the page and the next chip and rows still work", async ({ page }) => {
    await seedYear(page);
    await page.goto("/years");
    const chip = page.getByTestId("year-chip-inflation_rate");
    await chip.getByRole("button", { name: /Spending/ }).click();
    await chip.getByLabel("Spending grows").fill("4");
    await withHtmxSwap(page, () => chip.getByRole("button", { name: "Save" }).click());

    await expect(page.getByTestId("year-chip-inflation_rate")).toContainText("+4% a year");
    await expectChipOpensAndCancels(page);
    await expectYearToggles(page, thisYear + 3);
  });

  test("a refused save shows the error in its chip and keeps the page", async ({ page }) => {
    await seedYear(page);
    await page.goto("/years");
    const chip = page.getByTestId("year-chip-inflation_rate");
    await chip.getByRole("button", { name: /Spending/ }).click();
    const input = chip.getByLabel("Spending grows");
    await input.evaluate((el: HTMLInputElement) => {
      el.removeAttribute("max");
      el.removeAttribute("min");
    });
    await input.fill("500");
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/years/assumption") && res.status() === 400),
      chip.getByRole("button", { name: "Save" }).click(),
    ]);

    await expect(chip.getByTestId("year-chip-error").getByRole("alert")).toContainText("takes a number from");
    await expect(page.getByTestId("net-worth-chart")).toBeVisible();
  });

  test("a year whose months failed to load asks again when reopened", async ({ page }) => {
    await seedYear(page);
    await page.goto("/years");
    let failed = false;
    await page.route("**/years/months?*", (route) => {
      if (failed) return route.continue();
      failed = true;
      return route.abort();
    });
    const toggle = row(page, thisYear + 1).getByRole("button", { name: new RegExp(`${thisYear + 1}`) });
    await toggle.click();
    await expect(row(page, thisYear + 1).getByRole("alert")).toContainText("Couldn't load the months");

    await toggle.click();
    await toggle.click();
    await expect(row(page, thisYear + 1).getByTestId("year-month")).toHaveCount(12);
  });
});
