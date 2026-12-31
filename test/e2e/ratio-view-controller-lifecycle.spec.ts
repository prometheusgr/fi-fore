import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2201: public/ratio-view-controller.js switches one card's views and saves once per click, across htmx swaps.

const SHOP = "E2E-2201-Lifecycle";

function previousMonthLabel(): string {
  const [year, month] = getPreviousMonth(getCurrentMonth()).split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
}

async function seed(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const account = await page.request.post("/api/accounts", { data: { name: "Lifecycle Cash", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  for (const month of [getPreviousMonth(getCurrentMonth()), getCurrentMonth()]) {
    await createTransaction(page, { date: `${month}-01`, account: "Lifecycle Cash", description: "Pay", amount: 3000, category: "Income" });
  }
  await createCategory(page, SHOP);
  await createTransaction(page, { date: `${getCurrentMonth()}-02`, account: "Lifecycle Cash", description: "Shop", amount: -700, category: SHOP });
  await createForecast(page, { category: SHOP, amount: -800, frequency: "monthly", account_type: "cash" });
}

function countSaves(page: Page): { count: () => number } {
  let saves = 0;
  page.on("request", (req) => {
    if (req.url().includes("/api/home/ratio/view") && req.method() === "PUT") saves++;
  });
  return { count: () => saves };
}

async function clickView(page: Page, scope: string, view: string) {
  await Promise.all([
    page.waitForResponse((resp) => resp.url().includes("/api/home/ratio/view")),
    page.getByTestId(scope).getByTestId(`ratio-view-${view}`).click(),
  ]);
  await expect(page.getByTestId(scope).getByTestId(`ratio-panel-${view}`)).toBeVisible();
}

test.describe("Ratio views - controller lifecycle (#2201)", () => {
  test.beforeEach(async ({ page }) => {
    await seed(page);
  });

  test("a second init binds nothing twice: one save per click", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-view-switch")).toBeVisible();
    await page.evaluate(() => {
      const controller = (window as unknown as { RatioViewController: { init(): void } }).RatioViewController;
      controller.init();
      controller.init();
    });
    const saves = countSaves(page);

    await clickView(page, "home-ratio", "gap");

    expect(saves.count()).toBe(1);
  });

  test("switches after Days swaps in another month's card", async ({ page }) => {
    await page.goto(`/days?month=${getCurrentMonth()}&tab=ratio`);
    await expect(page.getByTestId("days-ratio-card").getByTestId("ratio-view-switch")).toBeVisible();
    await clickView(page, "days-ratio-card", "scorecard");

    await page.getByTestId("days-month-prev").click();
    await expect(page.getByTestId("days-ratio-card").getByRole("heading", { name: `Ratio · ${previousMonthLabel()}` })).toBeVisible();
    await expect(page.getByTestId("days-ratio-card").getByTestId("ratio-panel-scorecard")).toBeVisible();
    const saves = countSaves(page);

    await clickView(page, "days-ratio-card", "targets");

    expect(saves.count()).toBe(1);
  });

  test("works again after Back restores Home from htmx history", async ({ page }) => {
    await page.goto("/");
    await clickView(page, "home-ratio", "gap");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-days").click());

    await page.goBack();
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-view-switch")).toBeVisible();
    const saves = countSaves(page);

    await clickView(page, "home-ratio", "scorecard");

    expect(saves.count()).toBe(1);
  });

  test("works on Home after navigating to Days and back", async ({ page }) => {
    await page.goto("/");
    await clickView(page, "home-ratio", "gap");
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-days").click());
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-home").click());
    const saves = countSaves(page);

    await clickView(page, "home-ratio", "columns");

    expect(saves.count()).toBe(1);
  });

  test("the switcher's markup has no inline handlers", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("home-ratio").getByTestId("ratio-view-switch")).toBeVisible();

    const inline = await page.evaluate(() =>
      [...document.querySelectorAll('[data-controller="ratio-view"] *')].flatMap((el) => [...el.attributes].map((a) => a.name)).filter((name) => name.startsWith("on")),
    );
    expect(inline).toEqual([]);
  });
});
