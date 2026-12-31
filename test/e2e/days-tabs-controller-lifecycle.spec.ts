import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2336: Days shows one section at a time under underline tabs; the tab lives in the URL.

const MONTH = getPreviousMonth(getCurrentMonth());
const BAR = '[data-controller="days-tabs"]';

const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Check-in sections" }).getByRole("link", { name: new RegExp(`^${name}`) });

async function markDocument(page: Page) {
  await page.evaluate(() => ((window as unknown as Record<string, unknown>).__sameDocument = true));
}

const sameDocument = (page: Page) => page.evaluate(() => (window as unknown as Record<string, unknown>).__sameDocument === true);

test.describe("Days tabs controller lifecycle (#2336)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("opens on Cash with nothing to review; a tab swaps its section in by htmx and pushes the URL", async ({ page }) => {
    await page.goto(`/days?month=${MONTH}`);
    await expect(tab(page, "Cash")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("cash-position-section")).toBeVisible();
    await markDocument(page);

    await Promise.all([page.waitForURL(`**/days?month=${MONTH}&tab=ratio`), tab(page, "Ratio").click()]);

    await expect(tab(page, "Ratio")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("days-ratio-card")).toBeVisible();
    await expect(page.getByTestId("cash-position-section")).toHaveCount(0);
    expect(await sameDocument(page)).toBe(true);
  });

  test("Back and reload keep the tab", async ({ page }) => {
    await page.goto(`/days?month=${MONTH}`);
    await Promise.all([page.waitForURL(/tab=categories/), tab(page, "Categories").click()]);
    await expect(page.getByTestId("category-view")).toBeVisible();

    await page.reload();
    await expect(tab(page, "Categories")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("category-view")).toBeVisible();

    await Promise.all([page.waitForURL(/tab=review/), tab(page, "Needs review").click()]);
    await expect(page.locator("#needs-review-section")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/tab=categories/);
    await expect(tab(page, "Categories")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("category-view")).toBeVisible();
  });

  test("opens on Needs review while it has items, with its count on the tab", async ({ page }) => {
    await createTransaction(page, { date: `${MONTH}-03`, description: "E2E-2336 Unplanned", amount: -42 });
    await page.goto(`/days?month=${MONTH}`);

    await expect(tab(page, "Needs review")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("days-tab-review-count")).toHaveText("1 item");
    await expect(page.locator("#needs-review-section")).toBeVisible();
    await expect(page.getByTestId("cash-position-section")).toHaveCount(0);
  });

  test("the Needs review pill keeps its count on tabs that don't load Needs review (#2349)", async ({ page }) => {
    await createTransaction(page, { date: `${MONTH}-03`, description: "E2E-2349 Unplanned", amount: -42 });
    await page.goto(`/days?month=${MONTH}&tab=cash`);
    await expect(page.getByTestId("days-tab-review-count")).toHaveText("1 item");

    for (const name of ["Ratio", "Categories"]) {
      await Promise.all([page.waitForURL(new RegExp(`tab=${name.toLowerCase()}`)), tab(page, name).click()]);
      await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
      await expect(page.getByTestId("days-tab-review-count")).toHaveText("1 item");
    }

    await page.goBack();
    await expect(tab(page, "Ratio")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("days-tab-review-count")).toHaveText("1 item");
  });

  test("an old #needs-review link opens the Needs review tab once, even after re-inits", async ({ page }) => {
    const tabLoads: string[] = [];
    page.on("request", (request) => {
      if (request.headers()["hx-request"] && request.url().includes("tab=review")) tabLoads.push(request.url());
    });

    await page.goto(`/days?month=${MONTH}#needs-review`);
    await expect(page).toHaveURL(new RegExp(`/days\\?month=${MONTH}&tab=review$`));
    await expect(tab(page, "Needs review")).toHaveAttribute("aria-current", "page");
    await expect(page.locator(BAR)).toHaveAttribute("data-bound", "true");

    await page.evaluate(() => {
      const controller = (window as unknown as { DaysTabsController: { init(): void } }).DaysTabsController;
      controller.init();
      controller.init();
      document.dispatchEvent(new CustomEvent("htmx:afterSwap", { detail: { target: document.getElementById("main") } }));
    });
    await expect(page.locator("#needs-review-section")).toBeVisible();
    expect(tabLoads).toHaveLength(1);
  });

  test("a cash breakdown's #item- link lands on Categories and keeps the hash", async ({ page }) => {
    await page.goto(`/days?month=${MONTH}#item-t999999`);
    await expect(page).toHaveURL(new RegExp(`/days\\?month=${MONTH}&tab=categories#item-t999999$`));
    await expect(page.getByTestId("category-view")).toBeVisible();
  });

  test("the bar uses data attributes, no inline handlers, and icons hidden from assistive tech", async ({ page }) => {
    await page.goto(`/days?month=${MONTH}`);
    const bar = page.locator(BAR);
    await expect(bar.locator("a")).toHaveCount(4);
    expect(await bar.evaluate((el) => el.outerHTML)).not.toMatch(/\son[a-z]+=/i);
    await expect(bar.locator('svg[aria-hidden="true"]')).toHaveCount(4);
    await expect(page.locator(".jump-to-nav")).toHaveCount(0);
  });
});
