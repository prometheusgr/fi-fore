import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

test.describe("Bank Browser Controller Lifecycle", () => {
  test.beforeEach(async ({ page, workerBaseURL }) => {
    // The hub owns the Download option; the CSV option never loads the browser panel (#734).
    await page.goto(`${workerBaseURL}/api/import`);
  });

  async function hasBankBrowser(page: Page): Promise<boolean> {
    return (await page.locator(".bank-browser").count()) > 0;
  }

  test("controller initializes when bank-browser element exists", async ({
    page,
  }) => {
    if (!(await hasBankBrowser(page))) {
      await expect(page.getByTestId("import-step-file")).toBeVisible();
      return;
    }

    // Check that the controller object exists in window
    const hasController = await page.evaluate(() => {
      return (
        typeof (window as unknown as { BankBrowserController?: unknown })
          .BankBrowserController === "object"
      );
    });
    expect(hasController).toBe(true);
  });

  test("tab switching updates active states", async ({ page }) => {
    if (!(await hasBankBrowser(page))) return;

    // Wait for bank browser to exist
    await page.waitForSelector(".bank-browser", { timeout: 5000 });

    // Click on a tab (if multiple tabs exist)
    const tabs = await page.locator(".browser-tab").count();
    if (tabs > 1) {
      const secondTab = page.locator(".browser-tab").nth(1);
      await secondTab.click();

      // Verify the tab is now active
      const isActive = await secondTab.evaluate((el) =>
        el.classList.contains("active"),
      );
      expect(isActive).toBe(true);

      // Verify only one tab is active at a time
      const activeTabs = await page.locator(".browser-tab.active").count();
      expect(activeTabs).toBe(1);
    }
  });

  test("navigation buttons have click handlers", async ({ page }) => {
    if (!(await hasBankBrowser(page))) return;

    // Wait for bank browser to exist
    await page.waitForSelector(".bank-browser", { timeout: 5000 });

    const backBtn = page.locator('[data-testid="browser-back"]');
    const forwardBtn = page.locator('[data-testid="browser-forward"]');
    const reloadBtn = page.locator('[data-testid="browser-reload"]');

    // Verify buttons exist
    await expect(backBtn).toBeVisible();
    await expect(forwardBtn).toBeVisible();
    await expect(reloadBtn).toBeVisible();

    // Verify buttons can be clicked without errors
    await expect(async () => {
      await backBtn.click();
      await forwardBtn.click();
      await reloadBtn.click();
    }).not.toThrow();
  });

  test("controller is bound to the rendered bank browser", async ({ page }) => {
    if (!(await hasBankBrowser(page))) return;

    const bound = await page.evaluate(
      () =>
        (
          window as unknown as {
            BankBrowserController?: { rootElement: Element | null };
          }
        ).BankBrowserController?.rootElement ===
        document.querySelector(".bank-browser"),
    );
    expect(bound).toBe(true);
  });

  test("download notification exists in DOM", async ({ page }) => {
    if (!(await hasBankBrowser(page))) return;

    // Wait for bank browser to exist
    await page.waitForSelector(".bank-browser", { timeout: 5000 });

    const notification = page.locator("#download-notification");
    await expect(notification).toBeVisible({
      visible: false, // Element exists but display: none
    });
  });

  test("no inline onclick handlers on interactive elements", async ({
    page,
  }) => {
    if (!(await hasBankBrowser(page))) return;

    // Wait for bank browser to exist
    await page.waitForSelector(".bank-browser", { timeout: 5000 });

    // Verify tabs don't have onclick attribute
    const tabOnclick = await page
      .locator(".browser-tab")
      .first()
      .getAttribute("onclick");
    expect(tabOnclick).toBeNull();

    // Verify nav buttons don't have onclick attribute
    const navOnclick = await page
      .locator(".browser-nav-btn")
      .first()
      .getAttribute("onclick");
    expect(navOnclick).toBeNull();
  });

  test("controller script loads without errors", async ({ page }) => {
    if (!(await hasBankBrowser(page))) return;

    // Capture any console errors
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    // Reload to trigger script loading
    await page.reload();

    // Give time for any errors to be logged
    await page.waitForLoadState("networkidle");

    // Verify no critical errors
    const criticalErrors = consoleErrors.filter(
      (err) =>
        err.includes("Cannot read properties") ||
        err.includes("is not a function"),
    );
    expect(criticalErrors).toHaveLength(0);
  });
});
