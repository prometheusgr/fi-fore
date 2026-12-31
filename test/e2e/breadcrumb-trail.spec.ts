import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

const trail = (page: Page) => page.getByTestId("breadcrumb-trail");

// Stands in for an in-app link into #main from a page that has none to the next stop.
async function followInAppLink(page: Page, url: string): Promise<void> {
  await withHtmxSwap(page, () => page.evaluate((target) => window.htmx.ajax("GET", target, { target: "#main", swap: "innerHTML" }), url));
}

// Retries: after a full page load the trail renders on DOMContentLoaded, after the URL already shows (#2445).
async function expectCrumbs(page: Page, texts: string[]): Promise<void> {
  await expect(trail(page).locator("[data-crumb]")).toHaveText(texts);
}

// An in-app link into #main that pushes history, as Days' links do (Transactions moved to the sidebar, #1565).
async function openTransactionsFromDays(page: Page): Promise<void> {
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/api/transactions";
    link.textContent = "Transactions";
    link.dataset.testid = "e2e-in-app-transactions";
    link.setAttribute("hx-get", "/api/transactions");
    link.setAttribute("hx-target", "#main");
    link.setAttribute("hx-push-url", "true");
    document.querySelector(".page-content")!.prepend(link);
    window.htmx.process(link);
  });
  await withHtmxSwap(page, () => page.getByTestId("e2e-in-app-transactions").click());
}

test.describe("Breadcrumb trail (#1434)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("a single page shows no trail; a drill-down grows it with earlier pages as links", async ({ page }) => {
    await page.goto("/days");
    await expect(trail(page)).toBeHidden();

    await openTransactionsFromDays(page);
    await expect(trail(page)).toBeVisible();
    await expect(trail(page).getByTestId("breadcrumb-link-0")).toHaveText("Check-in");
    await expect(trail(page).getByTestId("breadcrumb-link-0")).toHaveAttribute("href", "/days");
    await expect(trail(page).getByTestId("breadcrumb-current")).toHaveText("Transactions");
    await expect(trail(page).getByTestId("breadcrumb-current")).toHaveAttribute("aria-current", "page");
  });

  test("a crumb restores its exact URL, filters kept, and cuts the trail back", async ({ page }) => {
    await page.goto("/api/transactions?description=coffee");
    await followInAppLink(page, "/days");
    await followInAppLink(page, "/api/accounts");
    await expectCrumbs(page, ["Transactions", "Check-in", "Accounts"]);

    await withHtmxSwap(page, () => trail(page).getByTestId("breadcrumb-link-0").click());
    await expect(page).toHaveURL(/\/api\/transactions\?description=coffee$/);
    await expect(page.getByRole("searchbox", { name: "Search transactions" })).toHaveValue("coffee");
    await expect(trail(page)).toBeHidden();
  });

  test("a main-nav click starts a new trail", async ({ page }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);
    await expect(trail(page)).toBeVisible();

    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-days").click());
    await expect(trail(page)).toBeHidden();
    await followInAppLink(page, "/api/accounts");
    await expectCrumbs(page, ["Check-in", "Accounts"]);
  });

  test("the app bar brand is main nav too: it starts a new trail at Home (#1024, #2343)", async ({ page }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);
    await expect(trail(page)).toBeVisible();

    await withHtmxSwap(page, () => page.getByTestId("app-bar-brand").click());
    await expect(page).toHaveURL(/\/home$/);
    await expect(trail(page)).toBeHidden();
  });

  test("revisiting a page in the trail trims back to it, no duplicate", async ({ page }) => {
    await page.goto("/home");
    await followInAppLink(page, "/days");
    await followInAppLink(page, "/api/accounts");
    await followInAppLink(page, "/days");
    await expectCrumbs(page, ["Home", "Check-in"]);
  });

  test("more than four pages collapse the middle to an ellipsis", async ({ page }) => {
    await page.goto("/home");
    for (const url of ["/days", "/api/accounts", "/api/setup", "/years"]) {
      await followInAppLink(page, url);
    }
    await expectCrumbs(page, ["Home", "…", "Accounts", "Setup", "Outlook"]);
    await expect(trail(page).locator("a[data-crumb]")).toHaveCount(3);
  });

  test("a filter change on the same page keeps one crumb with the new URL", async ({ page }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);
    const description = page.getByRole("searchbox", { name: "Search transactions" });
    await description.fill("tea");
    await description.press("Enter");
    await expect(page).toHaveURL(/description=tea/);
    await expectCrumbs(page, ["Check-in", "Transactions"]);
  });

  test("a full load of another page starts a new trail", async ({ page }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);
    await expect(trail(page)).toBeVisible();
    await page.goto("/api/accounts");
    await expect(trail(page)).toBeHidden();
    await followInAppLink(page, "/days");
    await expectCrumbs(page, ["Accounts", "Check-in"]);
  });

  test("browser Back keeps the trail in step with the page shown", async ({ page }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);
    await expect(trail(page)).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/days$/);
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();
    await expect(trail(page)).toBeHidden();
    await followInAppLink(page, "/api/accounts");
    await expectCrumbs(page, ["Check-in", "Accounts"]);
  });

  test("a failed main-nav load does not wipe the trail later", async ({ page }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);
    await page.route("**/api/month", (route) => route.fulfill({ status: 500, body: "boom" }));
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/month")),
      page.getByTestId("nav-bar").getByTestId("nav-item-month").click(),
    ]);
    await followInAppLink(page, "/api/accounts");
    await expectCrumbs(page, ["Check-in", "Transactions", "Accounts"]);
  });

  test("a damaged stored trail shows no bar and breaks nothing", async ({ page }) => {
    await page.goto("/days");
    await page.evaluate(() => window.sessionStorage.setItem("fifore.trail", "[null, 5]"));
    await openTransactionsFromDays(page);
    await expect(page.getByTestId("page-name")).toHaveText("Transactions");
    await expect(trail(page)).toBeHidden();
    await followInAppLink(page, "/api/accounts");
    await expectCrumbs(page, ["Transactions", "Accounts"]);
  });

  test("blocked storage shows no trail and navigation still works", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "sessionStorage", {
        get() {
          throw new Error("blocked");
        },
      });
    });
    await page.goto("/days");
    await openTransactionsFromDays(page);
    await expect(page.getByTestId("page-name")).toHaveText("Transactions");
    await expect(trail(page)).toBeHidden();
  });

  test("a fresh session (app restart) starts with no trail", async ({ page, browser }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);
    await expect(trail(page)).toBeVisible();

    const restarted = await browser.newPage({ baseURL: new URL(page.url()).origin });
    try {
      await restarted.goto("/api/accounts");
      await expect(restarted.getByTestId("breadcrumb-trail")).toBeHidden();
    } finally {
      await restarted.close();
    }
  });
});

test.describe("Breadcrumb trail on a phone (#1434)", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("shows only ‹ previous page, one tap back, without side scroll", async ({ page }) => {
    await page.goto("/days");
    await openTransactionsFromDays(page);

    const back = trail(page).getByTestId("breadcrumb-back");
    await expect(back).toBeVisible();
    await expect(back).toHaveText("‹ Check-in");
    await expect(trail(page).getByTestId("breadcrumb-link-0")).toBeHidden();
    const box = (await trail(page).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(375);

    await withHtmxSwap(page, () => back.click());
    await expect(page).toHaveURL(/\/days$/);
  });
});
