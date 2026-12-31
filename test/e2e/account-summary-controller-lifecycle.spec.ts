import Database from "better-sqlite3";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import type { AppWindow } from "./helpers/browser-globals";
import { withHtmxSwap } from "./helpers/htmx";

const sidePanel = (page: Page) => page.locator(".page-body").getByTestId("nav-account-summary");

function seedTwoCashAccounts(dbPath: string): void {
  const db = new Database(dbPath);
  try {
    db.exec("DELETE FROM reconciliation_matches; DELETE FROM transactions; DELETE FROM accounts;");
    db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash'), ('Visa', 'credit')").run();
    db.prepare(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck', 500, 'Uncategorized')",
    ).run();
  } finally {
    db.close();
  }
}

test.describe("Account summary controller lifecycle (#1073)", () => {
  test.beforeEach(async ({ page, workerDbPath }) => {
    seedTwoCashAccounts(workerDbPath);
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
    await page.goto("/days");
    await expect(sidePanel(page).getByTestId("account-summary")).toBeVisible();
  });

  test("initializes and binds the panel once", async ({ page }) => {
    const ready = await page.evaluate(
      () => (window as unknown as AppWindow).AccountSummaryController?.initialized === true,
    );
    expect(ready).toBe(true);
    await expect(sidePanel(page)).toHaveAttribute("data-bound", "true");
  });

  test("re-initializes after an HTMX swap: one toggle per click, open groups kept", async ({ page }) => {
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-year").click());
    await expect(page.getByTestId("nav-bar").getByTestId("nav-item-year")).toHaveAttribute("aria-current", "page");
    await expect(sidePanel(page).getByTestId("account-summary")).toBeVisible();
    await expect(sidePanel(page)).toHaveAttribute("data-bound", "true");

    const cash = sidePanel(page).getByTestId("account-summary-group-cash");
    await cash.locator("summary").click();
    await expect(cash).toHaveAttribute("open", "");

    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-month").click());
    await expect(page.getByTestId("nav-bar").getByTestId("nav-item-month")).toHaveAttribute("aria-current", "page");
    await expect(sidePanel(page).getByTestId("account-summary-group-cash")).toHaveAttribute("open", "");
    await expect(sidePanel(page).getByTestId("account-summary-group-credit")).not.toHaveAttribute("open", "");
  });

  test("after an HTMX swap a hover opens one account card, closed in the carried-over copy (#2382)", async ({ page }) => {
    const cash = sidePanel(page).getByTestId("account-summary-group-cash");
    await cash.locator("summary").click();
    await cash.locator(".account-summary-row").first().hover();
    await expect(cash.locator(".account-card:visible")).toHaveCount(1);

    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-year").click());
    await expect(page.getByTestId("nav-bar").getByTestId("nav-item-year")).toHaveAttribute("aria-current", "page");
    await expect(sidePanel(page)).toHaveAttribute("data-bound", "true");
    const swapped = sidePanel(page).getByTestId("account-summary-group-cash");
    await expect(swapped.locator(".account-card:visible")).toHaveCount(0);
    await expect(swapped.locator('[data-action="open-account-card"][aria-expanded="true"]')).toHaveCount(0);

    await swapped.locator(".account-summary-row").first().hover();
    await expect(swapped.locator(".account-card:visible")).toHaveCount(1);
    await swapped.locator('[data-action="open-account-card"]').first().click();
    await expect(swapped.locator(".account-card:visible")).toHaveCount(1);
    await expect(swapped.locator('[data-action="open-account-card"]').first()).toHaveAttribute("aria-expanded", "true");
  });

  test("has no inline handlers in the panel", async ({ page }) => {
    const count = await page
      .locator('[data-testid="nav-account-summary"] [onclick], [data-testid="nav-account-summary"] [onchange], [data-testid="nav-account-summary"] [ontoggle]')
      .count();
    expect(count).toBe(0);
  });

  test("a non-GET htmx request elsewhere reloads the panel", async ({ page }) => {
    const reloaded = page.waitForResponse((resp) => new URL(resp.url()).pathname === "/api/account-summary");
    await page.evaluate(() => {
      const button = document.createElement("button");
      button.setAttribute("hx-post", "/onboarding/dismiss-guide");
      button.setAttribute("hx-swap", "none");
      button.setAttribute("data-testid", "probe");
      document.body.appendChild(button);
      (window as unknown as { htmx: { process(el: Element): void } }).htmx.process(button);
    });
    await page.getByTestId("probe").click();
    await reloaded;
  });
});

test.describe("Account summary panel reload on #main re-render (#1082)", () => {
  test.beforeEach(async ({ page, workerDbPath }) => {
    seedTwoCashAccounts(workerDbPath);
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    await expect(sidePanel(page).getByTestId("account-summary")).toBeVisible();
  });

  // Pins one panel fetch after a #main POST: the re-rendered nav panel loads once.
  test("pins one panel fetch after a non-GET htmx request re-renders #main", async ({ page }) => {
    await page.route("**/api/probe-rerender", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: '<section class="nav-account-summary" data-testid="nested-nav-account-summary" data-controller="account-summary" hx-get="/api/account-summary" hx-trigger="load, fifore:balances-changed from:body" hx-swap="innerHTML"></section>',
      }),
    );
    let panelRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/account-summary") panelRequests++;
    });
    const rerendered = page.waitForResponse((resp) => new URL(resp.url()).pathname === "/api/probe-rerender");
    await page.evaluate(() => {
      const button = document.createElement("button");
      button.setAttribute("hx-post", "/api/probe-rerender");
      button.setAttribute("hx-target", "#main");
      button.setAttribute("hx-swap", "innerHTML");
      button.setAttribute("data-testid", "main-probe");
      document.body.appendChild(button);
      (window as unknown as { htmx: { process(el: Element): void } }).htmx.process(button);
    });
    await page.getByTestId("main-probe").click();
    await rerendered;
    await expect(page.getByTestId("nested-nav-account-summary")).toHaveAttribute("data-bound", "true");
    await page.waitForLoadState("networkidle");
    expect(panelRequests).toBe(1);
  });
});

test.describe("Account summary in the More menu lifecycle (#1090)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("binds once, keeps open groups and re-inits after an HTMX swap", async ({ page, workerDbPath }) => {
    seedTwoCashAccounts(workerDbPath);
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
    await page.goto("/days");
    const bar = page.getByTestId("nav-bottom-bar");
    await bar.getByTestId("nav-more-toggle").click();
    const more = page.getByTestId("nav-more-account-summary");
    await expect(more).toHaveAttribute("data-bound", "true");
    const cash = more.getByTestId("account-summary-group-cash");
    await expect(cash).toBeVisible();
    await cash.locator("summary").click();
    await expect(cash).toHaveAttribute("open", "");

    await withHtmxSwap(page, () => bar.getByTestId("nav-item-year").click());
    await expect(bar.getByTestId("nav-item-year")).toHaveAttribute("aria-current", "page");
    await bar.getByTestId("nav-more-toggle").click();
    await expect(page.getByTestId("nav-more-account-summary")).toHaveAttribute("data-bound", "true");
    await expect(page.getByTestId("nav-more-account-summary").getByTestId("account-summary-group-cash")).toHaveAttribute("open", "");
    await page.getByTestId("nav-more-account-summary").getByTestId("account-summary-group-credit").locator("summary").click();
    await expect(page.getByTestId("nav-more-account-summary").getByTestId("account-summary-group-credit")).toHaveAttribute("open", "");
  });
});
