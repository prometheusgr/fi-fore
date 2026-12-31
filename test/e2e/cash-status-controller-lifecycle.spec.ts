import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #1287: public/cash-status-controller.js opens and closes the breakdown dialog, once per figure, across htmx swaps.

async function seed(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const account = await page.request.post("/api/accounts", { data: { name: "Lifecycle Cash", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createTransaction(page, { date: `${getCurrentMonth()}-01`, account: "Lifecycle Cash", description: "Pay", amount: 900, category: "Income" });
}

function countBreakdownRequests(page: Page): () => number {
  let count = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/cash-status/breakdown")) count++;
  });
  return () => count;
}

async function openAndClose(page: Page, scope: string) {
  const button = page.getByTestId(scope).getByTestId("actual-revenue-open");
  await withHtmxSwap(page, () => button.click());
  const dialog = page.getByRole("dialog", { name: "How it adds up" });
  await expect(dialog.getByTestId("cash-breakdown")).toContainText("Pay");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
}

test.describe("Cash Status - controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seed(page);
  });

  test("opens on first load and again after the Cash tab swaps back in (#2336)", async ({ page }) => {
    await page.goto("/days?tab=cash");
    await openAndClose(page, "cash-position-section");
    await page.getByTestId("cash-status-section").evaluate((el) => el.setAttribute("data-old", "true"));

    await withHtmxSwap(page, () => page.getByTestId("days-tab-ratio").click());
    await withHtmxSwap(page, () => page.getByTestId("days-tab-cash").click());
    await expect(page.locator('[data-testid="cash-status-section"][data-old]')).toHaveCount(0);
    await expect(page.getByTestId("cash-status-section")).toHaveAttribute("data-bound", "true");

    await openAndClose(page, "cash-position-section");
    expect(await page.locator("#cash-breakdown-modal").count()).toBe(1);
  });

  test("a second init binds nothing twice: one request and one open per click", async ({ page }) => {
    const requests = countBreakdownRequests(page);
    await page.goto("/days?tab=cash");
    await expect(page.getByTestId("cash-position-section").getByTestId("actual-revenue-open")).toBeVisible();
    await page.evaluate(() => {
      const controller = (window as unknown as { CashStatusController: { init(): void } }).CashStatusController;
      controller.init();
      controller.init();
    });

    await openAndClose(page, "cash-position-section");

    expect(requests()).toBe(1);
  });

  test("works on Days after navigating to Home and back", async ({ page }) => {
    await page.goto("/days?tab=cash");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-home").click());
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-days").click());
    await withHtmxSwap(page, () => page.getByTestId("days-tab-cash").click());

    await openAndClose(page, "cash-position-section");
  });

  test("works again after Back restores Days from htmx history", async ({ page }) => {
    await page.goto("/days?tab=cash");
    await openAndClose(page, "cash-position-section");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-home").click());
    await expect(page.getByTestId("home-headline-slot").getByTestId("cash-tile-cash")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/days\?tab=cash$/);

    await openAndClose(page, "cash-position-section");
    expect(await page.locator("#cash-breakdown-modal").count()).toBe(1);
  });

  test("has no inline handlers", async ({ page }) => {
    await page.goto("/days?tab=cash");
    await expect(page.getByTestId("cash-position-section").getByTestId("actual-revenue-open")).toBeVisible();
    const count = await page.evaluate(
      () =>
        Array.from(document.querySelectorAll('[data-testid="cash-status-section"] *')).filter((el) =>
          Array.from(el.attributes).some((attr) => attr.name.startsWith("on")),
        ).length,
    );
    expect(count).toBe(0);
  });
});
