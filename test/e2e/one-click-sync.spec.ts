import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createTransaction, getCurrentMonth } from "./helpers/test-data";

/**
 * #2282: one-click SimpleFIN sync — the sidebar's Sync now triggers a sync in place
 * instead of navigating to the import page, shows progress and a result summary.
 */

const BOX = '[data-testid="nav-account-summary"] [data-testid="sync-box"]';

/** Seed a transaction so the account summary panel (and sync box) renders. */
async function seedTransaction(page: Page) {
  await createTransaction(page, {
    date: `${getCurrentMonth()}-02`,
    description: `E2E one-click sync ${Date.now()}`,
    amount: -15,
  });
}

/**
 * Simulate a SimpleFIN-connected sync box: remove the hx-get from Sync now buttons
 * so the controller takes over (the test DB has no SimpleFIN, so buttons render as "Import" with hx-get).
 * Call after the page has loaded and the sync box is visible.
 */
async function simulateSimpleFin(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll('[data-action="sync-now"][hx-get]').forEach((btn) => {
      btn.removeAttribute("hx-get");
      btn.removeAttribute("hx-target");
      btn.removeAttribute("hx-swap");
      btn.removeAttribute("hx-push-url");
      const label = btn.querySelector(".sync-box-label");
      if (label) label.textContent = "Sync now";
      if ((window as unknown as Record<string, unknown>).htmx) {
        (window as unknown as Record<string, { process: (el: Element) => void }>).htmx.process(btn);
      }
    });
  });
}

/** Mock POST /api/sync to return a successful result without actually calling SimpleFIN. */
async function mockSyncEndpoint(page: Page, response: Record<string, unknown> = {}) {
  const defaultResponse = {
    success: true,
    data: {
      imported: 3,
      accounts: 2,
      skipped: false,
    },
  };
  await page.route("**/api/sync", async (route: Route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...defaultResponse, ...response }),
      });
    } else {
      await route.continue();
    }
  });
}

/** Mock POST /api/sync to return an error. */
async function mockSyncError(page: Page) {
  await page.route("**/api/sync", async (route: Route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ success: false, error: { message: "Sync failed. Try again later." } }),
      });
    } else {
      await route.continue();
    }
  });
}

test.describe("One-click sync - in-place sync", () => {
  test.beforeEach(async ({ page }) => {
    await seedTransaction(page);
  });

  test("Sync now triggers an in-place sync and shows results without navigating", async ({ page }) => {
    await mockSyncEndpoint(page);
    await page.goto("/home");
    const box = page.locator(BOX);
    await expect(box).toBeVisible();
    await simulateSimpleFin(page);

    const url = page.url();
    await box.getByTestId("sync-now").click();

    // Should show sync results (mock returns instantly, so "done" arrives without catching "running")
    await expect(box).toHaveAttribute("data-state", "done");
    // Should NOT navigate away
    expect(page.url()).toBe(url);
    await expect(box.getByTestId("sync-result")).toBeVisible();
    await expect(box.getByTestId("sync-result")).toContainText("3");
  });

  test("Sync now shows failure alert and Retry re-triggers", async ({ page }) => {
    await mockSyncError(page);
    await page.goto("/home");
    const box = page.locator(BOX);
    await expect(box).toBeVisible();
    await simulateSimpleFin(page);

    await box.getByTestId("sync-now").click();
    await expect(box).toHaveAttribute("data-state", "failed");
    const alert = box.getByRole("alert");
    await expect(alert).toBeVisible();

    // Switch to success for retry
    await page.unroute("**/api/sync");
    await mockSyncEndpoint(page);
    await alert.getByTestId("sync-now-retry").click();
    await expect(box).toHaveAttribute("data-state", "done");
  });

  test("sync result panel has a link to full import page", async ({ page }) => {
    await mockSyncEndpoint(page);
    await page.goto("/home");
    const box = page.locator(BOX);
    await expect(box).toBeVisible();
    await simulateSimpleFin(page);
    await box.getByTestId("sync-now").click();
    await expect(box).toHaveAttribute("data-state", "done");

    const link = box.getByTestId("sync-result-details-link");
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/api\/import/);
  });

  test("sidebar refreshes after sync completes", async ({ page }) => {
    await mockSyncEndpoint(page);
    await page.goto("/home");
    const box = page.locator(BOX);
    await expect(box).toBeVisible();
    await simulateSimpleFin(page);

    await box.getByTestId("sync-now").click();
    await expect(box).toHaveAttribute("data-state", "done");
    // The sidebar refreshes after a brief delay to let the user see the result.
    const refreshResponse = await page.waitForResponse(
      (resp) => new URL(resp.url()).pathname === "/api/account-summary",
      { timeout: 10000 },
    );
    expect(refreshResponse.ok()).toBe(true);
  });

  test("held sync shows paused message instead of Up to date", async ({ page }) => {
    await mockSyncEndpoint(page, { data: { imported: 0, accounts: 0, skipped: false, held: true } });
    await page.goto("/home");
    const box = page.locator(BOX);
    await expect(box).toBeVisible();
    await simulateSimpleFin(page);

    await box.getByTestId("sync-now").click();
    await expect(box).toHaveAttribute("data-state", "done");
    await expect(box.getByTestId("sync-result-text")).toContainText("paused");
  });

  test("without SimpleFIN banks, Import button still navigates to import page", async ({ page }) => {
    // No SimpleFIN setup — just the basic transaction, so the button says "Import"
    await page.goto("/home");
    const box = page.locator(BOX);
    await expect(box).toBeVisible();

    const button = box.getByTestId("sync-now");
    const buttonText = await button.textContent();
    if (buttonText?.includes("Import")) {
      await button.click();
      await expect(page).toHaveURL(/\/api\/import/);
    }
  });
});

test.describe("One-click sync - phone More menu", () => {
  test("sync from phone More menu works in place", async ({ page }) => {
    await seedTransaction(page);
    await mockSyncEndpoint(page);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/home");

    const bar = page.getByTestId("nav-bottom-bar");
    await Promise.all([
      page.waitForResponse((resp) => new URL(resp.url()).pathname === "/api/account-summary"),
      bar.getByTestId("nav-more-toggle").click(),
    ]);

    const moreBox = page.getByTestId("nav-more-account-summary").getByTestId("sync-box");
    await expect(moreBox).toBeVisible();
    await simulateSimpleFin(page);
    await moreBox.getByTestId("sync-now").click();
    await expect(moreBox).toHaveAttribute("data-state", "done");
  });
});
