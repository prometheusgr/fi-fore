import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createCategory, createForecast, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #1898: public/ratio-image-controller.js opens one preview dialog per Ratio card, across htmx swaps and history.

const SHOP = "E2E-1898-Shop";

async function seed(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const account = await page.request.post("/api/accounts", { data: { name: "Lifecycle Cash", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createTransaction(page, { date: `${getCurrentMonth()}-01`, account: "Lifecycle Cash", description: "Pay", amount: 2000, category: "Income" });
  await createCategory(page, SHOP);
  await createTransaction(page, { date: `${getCurrentMonth()}-02`, account: "Lifecycle Cash", description: "Shop", amount: -500, category: SHOP });
  await createForecast(page, { category: SHOP, amount: -600, frequency: "monthly", account_type: "cash" });
}

// Save as image sits in the card's menu (#2381); closing the dialog returns focus to the menu's toggle.
async function openFromMenu(page: Page, scope: string) {
  await page.getByTestId(scope).getByTestId("ratio-menu-toggle").click();
  await page.getByTestId(scope).getByTestId("ratio-image-open").click();
}

async function openAndClose(page: Page, scope: string) {
  const toggle = page.getByTestId(scope).getByTestId("ratio-menu-toggle");
  await openFromMenu(page, scope);
  const dialog = page.getByRole("dialog", { name: "Save as image" });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.getByTestId("ratio-image-preview").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1200);
  await dialog.getByRole("button", { name: "Close" }).last().click();
  await expect(dialog).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(page.getByTestId(scope).getByTestId("ratio-menu-toggle")).toHaveAttribute("aria-expanded", "false");
}

test.describe("Ratio image - controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seed(page);
  });

  test("a second init binds nothing twice: one dialog, one download per Save", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-menu-toggle")).toBeVisible();
    await page.evaluate(() => {
      const controller = (window as unknown as { RatioImageController: { init(): void } }).RatioImageController;
      controller.init();
      controller.init();
    });
    let downloads = 0;
    page.on("download", () => downloads++);

    await openFromMenu(page, "home-ratio");
    const dialog = page.getByRole("dialog", { name: "Save as image" });
    await expect.poll(() => dialog.getByTestId("ratio-image-preview").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1200);
    await Promise.all([page.waitForEvent("download"), dialog.getByTestId("ratio-image-save").click()]);

    expect(downloads).toBe(1);
    expect(await page.locator("#ratio-image-modal").count()).toBe(1);
  });

  test("works on Home after navigating to Days and back, with one dialog in the page", async ({ page }) => {
    await page.goto("/");
    await openAndClose(page, "home-ratio");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-days").click());
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-home").click());

    await openAndClose(page, "home-ratio");
    expect(await page.locator("#ratio-image-modal").count()).toBe(1);
  });

  test("works again after Back restores Home from htmx history", async ({ page }) => {
    await page.goto("/");
    await openAndClose(page, "home-ratio");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-days").click());

    await page.goBack();
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-menu-toggle")).toBeVisible();

    await openAndClose(page, "home-ratio");
    expect(await page.locator("#ratio-image-modal").count()).toBe(1);
  });

  test("the card's markup has no inline handlers", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("ratio-menu-toggle")).toBeVisible();

    const inline = await page.evaluate(() =>
      [...document.querySelectorAll('[data-controller="ratio-image"] *, #ratio-image-modal *')].flatMap((el) => [...el.attributes].map((a) => a.name)).filter((name) => name.startsWith("on")),
    );
    expect(inline).toEqual([]);
  });
});
