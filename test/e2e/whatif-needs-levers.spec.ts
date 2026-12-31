import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, getCurrentMonth, getNextMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2579 (What-if starters for a roommate, a cheaper place, a cheaper car, another way to get around) at 1280 and 390.

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthWords(month: string): string {
  const [year, number] = month.split("-");
  return `${MONTH_NAMES[Number(number) - 1]} ${year}`;
}

async function seed(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createForecast(page, { category: "Paycheck", amount: 5000, frequency: "monthly", target_month: month });
  await createForecast(page, { category: "Home Mortgage", amount: -2800, frequency: "monthly", target_month: month, notes: "Home loan" });
  await createForecast(page, { category: "Automotive", amount: -300, frequency: "monthly", target_month: month, notes: "Car loan" });
  await createForecast(page, { category: "Gasoline/Fuel", amount: -150, frequency: "monthly", target_month: month });
  const res = await page.request.post("/api/scenarios", { data: { name: "A child", start_month: getNextMonth(month), items: [] } });
  expect(res.ok()).toBeTruthy();
}

async function startFromMenu(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: /New what-if/ }).click();
  await Promise.all([page.waitForURL(/compare=\d+,\d+$/), page.getByRole("menuitem", { name, exact: true }).click()]);
}

async function enterAmount(page: Page, amount: string): Promise<void> {
  const form = page.getByTestId("forecast-modal");
  await expect(form).toHaveClass(/is-in-place/);
  await page.locator("#forecast-amount").fill(amount);
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/scenarios?compare=")), form.getByRole("button", { name: "Save changes" }).click()]);
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(widths[0]).toBeLessThanOrEqual(widths[1]);
}

function split(page: Page, name: string) {
  return page.getByTestId("whatif-split").filter({ has: page.getByRole("heading", { name, exact: true }) });
}

test.describe("What-if changes to a need at 1280", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("A roommate opens on the home's category, and its rent puts Needs under the standard as a fact", async ({ page }) => {
    await seed(page);
    await page.goto("/api/scenarios");
    await startFromMenu(page, "A roommate");

    const group = page.getByTestId("whatif-group").filter({ has: page.getByRole("heading", { name: "A roommate" }) });
    await expect(group.locator('[data-state="what-if-line"]')).toHaveCount(1);
    await expect(group).toContainText("Rent from a roommate");
    await expect(page.locator("#forecast-category")).toHaveValue("Home Mortgage");
    await enterAmount(page, "800");

    const reading = split(page, "A roommate").getByTestId("whatif-split-change");
    await expect(reading).toHaveText(`Needs 65% → 49%, under the 50% standard from ${monthWords(getNextMonth(getCurrentMonth()))}`);
    await expect(reading).not.toContainText(/\b(should|consider|try)\b/i);
    await noSidewaysScroll(page);
  });

  test("A cheaper car stops today's car payment and fuel at their amounts and opens the new payment for an amount", async ({ page }) => {
    await seed(page);
    await page.goto("/api/scenarios");
    await startFromMenu(page, "A cheaper car");

    const group = page.getByTestId("whatif-group").filter({ has: page.getByRole("heading", { name: "A cheaper car" }) });
    await expect(group.locator('[data-state="what-if-line"]').filter({ hasText: "Car payment now" })).toContainText("$300.00");
    await expect(group.locator('[data-state="what-if-line"]').filter({ hasText: "Fuel now" })).toContainText("$150.00");
    await expect(page.locator("#forecast-amount")).toBeVisible();
    await expect(page.locator("#forecast-amount")).toHaveValue(/^0(\.00)?$/);
    await page.getByTestId("forecast-modal").getByRole("button", { name: "Cancel" }).click();

    const fuel = group.locator('[data-state="what-if-line"]').filter({ hasText: "Fuel for the new car" });
    await fuel.getByRole("button", { name: /Other actions/ }).click();
    await fuel.getByTestId("plan-edit").click();
    await expect(page.getByTestId("forecast-amount-help")).toHaveText("Saved as money going out.");
    await enterAmount(page, "40");
    await expect(group.locator('[data-state="what-if-line"]').filter({ hasText: "Fuel for the new car" })).toContainText(/[−-]\$40\.00/);
  });
});

test.describe("What-if changes to a need at 390", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the four starters sit in New what-if at 44px, and another way to get around reads without sideways scroll", async ({ page }) => {
    await seed(page);
    await page.goto("/api/scenarios");
    await page.getByRole("button", { name: /New what-if/ }).click();
    for (const name of ["A roommate", "A cheaper place", "A cheaper car", "Another way to get around"]) {
      const item = page.getByRole("menuitem", { name, exact: true });
      await expect(item).toBeVisible();
      const box = (await item.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x, `${name} starts on screen`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} ends on screen`).toBeLessThanOrEqual(390);
    }
    await Promise.all([page.waitForURL(/compare=\d+,\d+$/), page.getByRole("menuitem", { name: "Another way to get around", exact: true }).click()]);

    await expect(page.getByTestId("forecast-modal")).toContainText("Saved as money going out");
    await enterAmount(page, "90");
    await page.getByTestId("whatif-phone-pick").getByRole("button", { name: "Another way to get around", exact: true }).click();
    const reading = split(page, "Another way to get around").getByTestId("whatif-split-change");
    await expect(reading).toHaveText(/^Needs 65% → 58%, 8 points over 50%$/);
    await noSidewaysScroll(page);
  });

  test("an empty page lists all nine starters as cards with no sideways scroll", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/api/scenarios");
    await expect(page.getByTestId("whatif-starter")).toHaveCount(9);
    await expect(page.getByTestId("whatif-starter").filter({ hasText: "A roommate" })).toContainText("set against the home's cost");
    await noSidewaysScroll(page);
  });
});
