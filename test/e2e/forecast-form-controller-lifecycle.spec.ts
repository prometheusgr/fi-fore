import type { Page } from "@playwright/test";
import { planRow } from "./helpers/planItems";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseOther } from "./helpers/needs-review";

/** #1149, #1564: public/forecast-form-controller.js drives the one forecast form on every page, with no inline script. */

const CURRENT_MONTH = getCurrentMonth();

async function seed(page: Page) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-FMC-${stamp}`;
  const description = `E2E-ForecastModalCtl-${stamp}`;
  await createCategory(page, category);
  await createTransaction(page, { date: `${CURRENT_MONTH}-09`, description, amount: -18, category });
  return { stamp, description };
}

async function openFromRow(page: Page, description: string) {
  const row = page.locator(".unmatched-transaction-row").filter({ hasText: description }).first();
  await expect(row).toBeVisible({ timeout: 5_000 });
  await chooseOther(row, "Create plan item");
  const modal = page.locator("#forecast-modal");
  await expect(modal).toBeVisible();
  return modal;
}

test.describe("Forecast form - controller lifecycle", () => {
  test("the modal carries no inline script or handlers", async ({ page }) => {
    await seed(page);
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    const modal = page.locator("#forecast-modal");
    await expect(modal.locator("script")).toHaveCount(0);
    await expect(modal.locator("[onclick], [onchange], [onsubmit]")).toHaveCount(0);
  });

  test("after an HTMX swap, controls act once and save posts once", async ({ page }) => {
    const { stamp, description } = await seed(page);
    await page.goto(`/days?month=${CURRENT_MONTH}`);
    for (let swap = 0; swap < 2; swap++) {
      await withHtmxSwap(page, () => page.locator('nav a.nav-item[href="/days"]').first().click());
    }

    const modal = await openFromRow(page, description);
    await modal.getByRole("button", { name: "+ New Category" }).click();
    await expect(modal.locator("#new-category-form")).toBeVisible();

    const name = `E2E-FMC-New-${stamp}`;
    await modal.getByLabel("Category Name *").fill(name);
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/categories/quick")),
      modal.locator("#new-category-form").getByRole("button", { name: "Add" }).click(),
    ]);
    await expect(modal.locator("#new-category-form")).toBeHidden();
    await expect(modal.getByLabel("Category *")).toHaveValue(name);

    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/forecast/items") && r.method() === "POST") posts.push(r.url());
    });
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/forecast/items") && r.request().method() === "POST"),
      modal.getByRole("button", { name: "Create plan item" }).click(),
    ]);
    await expect(modal).toBeHidden();
    await expect(page.getByTestId("forecast-created-notice")).toBeVisible({ timeout: 5_000 });
    expect(posts).toHaveLength(1);
  });

  test("on the Forecast page, after swaps and Back, Add saves once and reloads the page", async ({ page }) => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const category = `E2E-FFC-${stamp}`;
    await createCategory(page, category);
    await page.goto("/api/forecasts");
    const bar = page.getByTestId("nav-bar");
    for (let swap = 0; swap < 2; swap++) {
      await bar.getByTestId("nav-more-toggle").click();
      await withHtmxSwap(page, () => bar.getByTestId("nav-item-forecasts").click());
    }
    await withHtmxSwap(page, () => bar.getByTestId("nav-item-days").click());
    await page.goBack();
    await expect(page.getByTestId("plan-add")).toBeVisible();

    await page.getByTestId("plan-add").click();
    const modal = page.getByTestId("forecast-modal");
    await expect(modal).toHaveClass(/active/);
    await expect(modal.getByRole("heading", { name: "Add plan item" })).toBeVisible();
    await modal.getByLabel("Category *").selectOption(category);
    await modal.getByLabel("Amount *").fill("-21");

    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/forecast/items") && r.method() === "POST") posts.push(r.url());
    });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/forecasts") && r.request().method() === "GET"),
      modal.getByRole("button", { name: "Save" }).click(),
    ]);
    await expect(modal).not.toHaveClass(/active/);
    await expect(planRow(page, category)).toBeAttached();
    expect(posts).toHaveLength(1);
  });
});
