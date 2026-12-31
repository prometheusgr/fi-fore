import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2335: public/month-header-controller.js opens the month picker once per click, across htmx swaps and Back.

function countPickerRequests(page: Page): () => number {
  let count = 0;
  page.on("request", (request) => {
    if (request.url().includes("/days/month-picker")) count++;
  });
  return () => count;
}

async function openAndClose(page: Page): Promise<void> {
  const opener = page.getByTestId("days-month-picker-open");
  await withHtmxSwap(page, () => opener.click());
  const dialog = page.getByRole("dialog", { name: "Choose a month" });
  await expect(dialog.getByTestId("days-month-option")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
}

test.describe("Month header - controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createTransaction(page, { date: `${getCurrentMonth()}-01`, description: "Coffee", amount: -5 });
  });

  test("a second init binds nothing twice: one request per click", async ({ page }) => {
    const requests = countPickerRequests(page);
    await page.goto("/days?tab=cash");
    await page.evaluate(() => {
      const controller = (window as unknown as { MonthHeaderController: { init(): void } }).MonthHeaderController;
      controller.init();
      controller.init();
    });
    await openAndClose(page);
    expect(requests()).toBe(1);
  });

  test("opens again after a tab swaps #main", async ({ page }) => {
    await page.goto("/days?tab=cash");
    await openAndClose(page);
    await page.getByTestId("days-month-header").evaluate((el) => el.setAttribute("data-old", "true"));
    await withHtmxSwap(page, () => page.getByTestId("days-tab-ratio").click());
    await expect(page.locator('[data-testid="days-month-header"][data-old]')).toHaveCount(0);
    await expect(page.getByTestId("days-month-header")).toHaveAttribute("data-bound", "true");
    await openAndClose(page);
    expect(await page.locator("#days-month-picker").count()).toBe(1);
  });

  test("opens again after Back restores Days from htmx history", async ({ page }) => {
    await page.goto("/days?tab=cash");
    await openAndClose(page);
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-home").click());
    await page.goBack();
    await expect(page.getByTestId("days-month-header")).toBeVisible();
    await openAndClose(page);
  });

  test("the header has no inline handlers", async ({ page }) => {
    await page.goto("/days?tab=cash");
    const inline = await page
      .getByTestId("days-month-header")
      .evaluate((el) => Array.from(el.querySelectorAll("*")).filter((node) => Array.from(node.attributes).some((a) => a.name.startsWith("on"))).length);
    expect(inline).toBe(0);
  });
});
