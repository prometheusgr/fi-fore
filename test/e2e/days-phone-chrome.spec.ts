import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { animationsFinished } from "./helpers/animations";
import { showAllNoPlanRows } from "./helpers/needs-review";

// #1056, #796, #858: Days chrome fits a 390px phone; desktop is unchanged.

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const TABS = '[aria-label="Check-in sections"]';

async function seedDays(page: Page, rows = 10) {
  const category = `E2E-1056-${Date.now()}`;
  await createCategory(page, category);
  for (let i = 0; i < rows; i++) {
    await createTransaction(page, {
      date: `${getCurrentMonth()}-0${(i % 9) + 1}`,
      description: `Phone ${category} ${i + 1}`,
      amount: -10 - i,
      category,
    });
  }
  await page.goto("/days");
  await page.waitForLoadState("networkidle");
  await showAllNoPlanRows(page);
  return category;
}

test.describe("Days chrome at phone width (#1056, #796, #858)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("the section tabs are one row that scrolls on its own, never the page (#2336)", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedDays(page);

    const tops = await page.locator(`${TABS} a`).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(tops).toHaveLength(4);
    expect(new Set(tops).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const targetMin = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--target-min")));
    expect(targetMin).toBeGreaterThan(0);
    for (const link of await page.locator(`${TABS} a`).all()) {
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(targetMin);
    }
    await expect(page.getByTestId("days-month-label")).toBeInViewport();
  });

  test("the Needs Review bulk bar pins to the top while scrolling", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedDays(page);
    await page.locator("#needs-review-section .transaction-checkbox").first().check();
    await page.evaluate(() => {
      const top = document.getElementById("needs-review-section")!.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, top + 300);
    });

    const bulk = (await page.getByTestId("bulk-actions-bar").boundingBox())!;
    expect(bulk.y).toBeGreaterThanOrEqual(-1);
    expect(bulk.y).toBeLessThan(16);
  });

  test("Back to Top clears the bottom navigation", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedDays(page, 30);
    await page.evaluate(() => window.scrollTo(0, 900));
    const button = page.locator("#scroll-to-top-btn");
    await expect(button).not.toHaveClass(/hidden/);
    await animationsFinished(button);

    const nav = (await page.getByTestId("nav-bottom-bar").boundingBox())!;
    const btn = (await button.boundingBox())!;
    expect(btn.y + btn.height).toBeLessThanOrEqual(nav.y);
  });

  test("desktop keeps the corner button", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedDays(page, 30);

    await page.evaluate(() => window.scrollTo(0, 900));
    const button = page.locator("#scroll-to-top-btn");
    await expect(button).not.toHaveClass(/hidden/);
    await animationsFinished(button);
    const btn = (await button.boundingBox())!;
    expect(DESKTOP.height - (btn.y + btn.height)).toBeCloseTo(30, 0);
  });
});
