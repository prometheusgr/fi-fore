import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createTransaction, getCurrentMonth } from "./helpers/test-data";
import type { AppWindow } from "./helpers/browser-globals";

/**
 * #2341: the sidebar's sync box — Sync now's running and failed states (moved from the Days
 * check-in strip, #502), re-binding after swaps, the rail's icon button and the phone's More menu.
 */

const BOX = '[data-testid="nav-account-summary"] [data-testid="sync-box"]';

type ImportWindowMock = {
  calls: number;
  settle: ((ok: boolean) => void) | null;
};

/** Desktop bridge whose openImportWindow() waits until the test settles it. */
async function mockImportWindow(page: Page) {
  await page.addInitScript(() => {
    const mock: { calls: number; settle: ((ok: boolean) => void) | null } = {
      calls: 0,
      settle: null,
    };
    (window as unknown as Record<string, unknown>)["__importWindow"] = mock;
    (window as unknown as Record<string, unknown>)["electronAPI"] = {
      onLaunchSyncSettled: (callback: () => void) => {
        (window as unknown as Record<string, unknown>)["__launchSyncSettled"] = callback;
      },
      openImportWindow: () => {
        mock.calls += 1;
        return new Promise<void>((resolve, reject) => {
          mock.settle = (ok) => (ok ? resolve() : reject(new Error("load failed")));
        });
      },
    };
  });
}

const importWindowCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __importWindow: ImportWindowMock }).__importWindow.calls);

const settleImportWindow = (page: Page, ok: boolean) =>
  page.evaluate((result) => {
    (window as unknown as { __importWindow: ImportWindowMock }).__importWindow.settle!(result);
  }, ok);

async function seedTransaction(page: Page) {
  await createTransaction(page, {
    date: `${getCurrentMonth()}-02`,
    description: `E2E sync box ${Date.now()}`,
    amount: -12,
  });
}

/** Fire the event every balance change fires, and wait for the panel to come back. */
async function refreshBalances(page: Page) {
  await Promise.all([
    page.waitForResponse((resp) => new URL(resp.url()).pathname === "/api/account-summary"),
    page.evaluate(() => (window as unknown as AppWindow).htmx.trigger(document.body, "fifore:balances-changed")),
  ]);
  await expect(page.locator(BOX)).toHaveCount(1);
}

test.describe("Sync box - desktop Sync now", () => {
  test.beforeEach(async ({ page }) => {
    await mockImportWindow(page);
    await seedTransaction(page);
    await page.goto("/home");
    await expect(page.locator(BOX)).toBeVisible();
  });

  test("shows running while the import window opens, then ready again", async ({ page }) => {
    const box = page.locator(BOX);
    await box.getByTestId("sync-now").click();

    await expect(box).toHaveAttribute("data-state", "running");
    await expect(box.getByRole("status")).toHaveText("Syncing…");
    await expect(box.getByTestId("sync-now")).toBeDisabled();
    expect(page.url()).toMatch(/\/home$/);

    await settleImportWindow(page, true);
    await expect(box).toHaveAttribute("data-state", "ready");
    await expect(box.getByTestId("sync-now")).toBeEnabled();
    await expect(box.getByRole("status")).toBeHidden();
  });

  test("shows the failure with Retry, and Retry tries again", async ({ page }) => {
    const box = page.locator(BOX);
    await box.getByTestId("sync-now").click();
    await settleImportWindow(page, false);

    const alert = box.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Couldn't refresh from your bank. Your data is unchanged.");

    await alert.getByRole("button", { name: "Retry" }).click();
    await expect(box).toHaveAttribute("data-state", "running");
    expect(await importWindowCalls(page)).toBe(2);

    await settleImportWindow(page, true);
    await expect(alert).toBeHidden();
  });

  test("re-binds once after the panel is swapped in again", async ({ page }) => {
    await refreshBalances(page);
    await refreshBalances(page);

    await page.locator(BOX).getByTestId("sync-now").click();
    expect(await importWindowCalls(page)).toBe(1);
    await settleImportWindow(page, true);
  });

  test("closes the phone's More menu when Sync now opens the import window", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const bar = page.getByTestId("nav-bottom-bar");
    await Promise.all([
      page.waitForResponse((resp) => new URL(resp.url()).pathname === "/api/account-summary"),
      bar.getByTestId("nav-more-toggle").click(),
    ]);
    await page.getByTestId("nav-more-account-summary").getByTestId("sync-now").click();
    expect(await importWindowCalls(page)).toBe(1);
    await expect(bar.getByTestId("nav-more-menu")).toBeHidden();
    await settleImportWindow(page, true);
  });

  test("reloads the box when the desktop launch sync settles, without navigating (#2370)", async ({ page }) => {
    const url = page.url();
    await Promise.all([
      page.waitForResponse((resp) => new URL(resp.url()).pathname === "/api/account-summary"),
      page.evaluate(() => (window as unknown as { __launchSyncSettled: () => void }).__launchSyncSettled()),
    ]);

    await expect(page.locator(BOX)).toHaveCount(1);
    expect(page.url()).toBe(url);
  });

  test("survives its script running twice", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.addScriptTag({ url: "/sync-box-controller.js" });

    await page.locator(BOX).getByTestId("sync-now").click();
    expect(await importWindowCalls(page)).toBe(1);
    expect(errors).toEqual([]);
    await settleImportWindow(page, true);
  });
});

test.describe("Sync box - page", () => {
  test("ends the sidebar balances on every page, with no inline handlers", async ({ page }) => {
    await seedTransaction(page);
    for (const path of ["/home", "/days", "/api/transactions"]) {
      await page.goto(path);
      const box = page.locator(BOX);
      await expect(box, path).toBeVisible();
      await expect(box.locator("[onclick], [onchange], [oninput], [onsubmit]")).toHaveCount(0);
    }
  });

  test("without the desktop bridge, the action opens the import page", async ({ page }) => {
    await seedTransaction(page);
    await page.goto("/home");
    await page.locator(BOX).getByTestId("sync-now").click();
    await expect(page).toHaveURL(/\/api\/import/);
  });

  test("Days has no check-in strip", async ({ page }) => {
    await seedTransaction(page);
    await page.goto("/days");
    await expect(page.getByTestId("days-tab-cash")).toBeVisible();
    await expect(page.getByTestId("checkin-strip")).toHaveCount(0);
    await expect(page.getByTestId("new-count")).toHaveCount(0);
  });

  test("on a phone the box sits in the More menu with the balances", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await seedTransaction(page);
    await page.goto("/home");
    await Promise.all([
      page.waitForResponse((resp) => new URL(resp.url()).pathname === "/api/account-summary"),
      page.getByTestId("nav-bottom-bar").getByTestId("nav-more-toggle").click(),
    ]);
    const more = page.getByTestId("nav-more-account-summary");
    await expect(more.getByTestId("sync-box")).toBeVisible();
    await expect(more.getByTestId("sync-now")).toBeVisible();

    // The sidebar is pre-filled from the last panel on the next page; the More copy's ids must not land there.
    const cached = await page.evaluate(
      () => (window as unknown as { AccountSummaryController: { lastPanelHtml: string } }).AccountSummaryController.lastPanelHtml,
    );
    expect(cached).not.toContain("more-sync-box-status");

    await more.getByTestId("sync-now").click();
    await expect(page).toHaveURL(/\/api\/import/);
    await expect(page.getByTestId("nav-bottom-bar").getByTestId("nav-more-menu")).toBeHidden();
  });

  test("the sidebar's remembered panel leaves the sync box to its own fetch", async ({ page }) => {
    await seedTransaction(page);
    await page.goto("/home");
    const sidebar = page.getByTestId("nav-account-summary");
    await expect(sidebar.getByTestId("sync-box")).toBeVisible();
    await sidebar.getByTestId("account-summary-group-cash").locator("summary").click();

    const cached = await page.evaluate(
      () => (window as unknown as { AccountSummaryController: { lastPanelHtml: string } }).AccountSummaryController.lastPanelHtml,
    );
    expect(cached).toContain("account-summary-group-cash");
    expect(cached).not.toContain('data-testid="sync-box"');
  });
});
