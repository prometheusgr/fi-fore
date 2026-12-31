/**
 * E2E Tests for Auto-Update Notification Banner
 * Tests that the banner appears, can be dismissed, and persists across HTMX navigation.
 * Uses a mocked window.electronAPI (injected via addInitScript) since tests
 * run against the Express server directly, not packaged Electron.
 */

import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { seedOnboardedHousehold } from "./helpers/test-data";

test.describe("Auto-update notification banner", () => {
  test.beforeEach(async ({ page }) => {
    // Inject a mock electronAPI before the page loads so the banner script
    // can register its listeners when DOMContentLoaded fires.
    await page.addInitScript(() => {
      type Listener = (data?: unknown) => void;
      const listeners: Record<string, Listener[]> = {};

      (window as unknown as Record<string, unknown>)["electronAPI"] = {
        onUpdateAvailable: (cb: Listener) => {
          listeners["update-available"] = listeners["update-available"] || [];
          listeners["update-available"].push(cb);
        },
        onUpdateDownloaded: (cb: Listener) => {
          listeners["update-downloaded"] = listeners["update-downloaded"] || [];
          listeners["update-downloaded"].push(cb);
        },
        onUpdateInstalling: (cb: Listener) => {
          listeners["update-installing"] = listeners["update-installing"] || [];
          listeners["update-installing"].push(cb);
        },
        onUpdateDownloadProgress: (cb: Listener) => {
          listeners["update-download-progress"] =
            listeners["update-download-progress"] || [];
          listeners["update-download-progress"].push(cb);
        },
        onUpdateError: (cb: Listener) => {
          listeners["update-error"] = listeners["update-error"] || [];
          listeners["update-error"].push(cb);
        },
        startUpdateDownload: async () => {
          (window as unknown as Record<string, unknown>)[
            "__startUpdateDownloadCalls"
          ] =
            (((window as unknown as Record<string, unknown>)[
              "__startUpdateDownloadCalls"
            ] as number | undefined) || 0) + 1;
        },
        installUpdate: async () => {
          const shouldFail = Boolean(
            (window as unknown as Record<string, unknown>)[
              "__installUpdateShouldFail"
            ],
          );

          (window as unknown as Record<string, unknown>)[
            "__installUpdateCalls"
          ] =
            (((window as unknown as Record<string, unknown>)[
              "__installUpdateCalls"
            ] as number | undefined) || 0) + 1;

          if (shouldFail) {
            throw new Error("install failed");
          }
        },
        removeUpdateListeners: () => {
          delete listeners["update-available"];
          delete listeners["update-downloaded"];
          delete listeners["update-installing"];
          delete listeners["update-download-progress"];
          delete listeners["update-error"];
        },
        // Test helper — trigger an event as if it came from the main process
        _trigger: (event: string, data?: unknown) => {
          (listeners[event] || []).forEach((cb) => cb(data));
        },
      };
    });

    await page.goto("/days");
    // Wait for HTMX to swap in the page content
    await page.waitForSelector(".nav-bar");
  });

  test("banner is hidden by default", async ({ page }) => {
    const banner = page.locator("#update-notification-banner");
    await expect(banner).not.toBeVisible();
  });

  test("banner appears with version when update is available", async ({
    page,
  }) => {
    await page.evaluate(() =>
      (
        window as unknown as Record<
          string,
          { _trigger: (event: string, data: unknown) => void }
        >
      )["electronAPI"]._trigger("update-available", { version: "0.2.0" }),
    );

    const banner = page.locator("#update-notification-banner");
    await expect(banner).toBeVisible();
    await expect(page.locator("#update-banner-message")).toContainText(
      "v0.2.0",
    );
  });

  test("action button says Download Update when update is available", async ({
    page,
  }) => {
    await page.evaluate(() =>
      (
        window as unknown as Record<
          string,
          { _trigger: (event: string, data: unknown) => void }
        >
      )["electronAPI"]._trigger("update-available", { version: "0.2.0" }),
    );

    await expect(page.locator("#update-banner-btn")).toContainText(
      "Download Update",
    );
  });

  test("dismiss button hides the banner", async ({ page }) => {
    await page.evaluate(() =>
      (
        window as unknown as Record<
          string,
          { _trigger: (event: string, data: unknown) => void }
        >
      )["electronAPI"]._trigger("update-available", { version: "0.2.0" }),
    );

    await page.locator("#update-banner-dismiss").click();
    await expect(page.locator("#update-notification-banner")).not.toBeVisible();
  });

  test("banner shows restart prompt after download completes", async ({
    page,
  }) => {
    await page.evaluate(() =>
      (
        window as unknown as Record<
          string,
          { _trigger: (event: string, data: unknown) => void }
        >
      )["electronAPI"]._trigger("update-downloaded"),
    );

    const banner = page.locator("#update-notification-banner");
    await expect(banner).toBeVisible();
    await expect(page.locator("#update-banner-btn")).toContainText(
      "Restart & Install",
    );
    await expect(page.locator("#update-banner-message")).toContainText(
      "quit fi-fore",
    );
  });

  test("install button switches to installing state and invokes the install API", async ({
    page,
  }) => {
    await page.evaluate(() =>
      (
        window as unknown as Record<
          string,
          { _trigger: (event: string, data?: unknown) => void }
        >
      )["electronAPI"]._trigger("update-downloaded"),
    );

    await page.locator("#update-banner-btn").click();

    await expect(page.locator("#update-banner-btn")).toContainText(
      "Installing",
    );
    await expect(page.locator("#update-banner-btn")).toBeDisabled();
    await expect(page.locator("#update-banner-message")).toContainText(
      "Closing fi-fore",
    );

    const installCalls = await page.evaluate(
      () =>
        ((window as unknown as Record<string, unknown>)[
          "__installUpdateCalls"
        ] as number | undefined) || 0,
    );

    expect(installCalls).toBe(1);
  });

  test("update-installing event forces installing UI state", async ({
    page,
  }) => {
    await page.evaluate(() =>
      (
        window as unknown as Record<
          string,
          { _trigger: (event: string, data?: unknown) => void }
        >
      )["electronAPI"]._trigger("update-installing"),
    );

    await expect(page.locator("#update-notification-banner")).toBeVisible();
    await expect(page.locator("#update-banner-btn")).toContainText(
      "Installing",
    );
    await expect(page.locator("#update-banner-btn")).toBeDisabled();
    await expect(page.locator("#update-banner-message")).toContainText(
      "Closing fi-fore",
    );
  });

  test("install failure restores retryable install state", async ({ page }) => {
    await page.evaluate(() => {
      (window as unknown as Record<string, unknown>)[
        "__installUpdateShouldFail"
      ] = true;
      (
        window as unknown as Record<
          string,
          { _trigger: (event: string, data?: unknown) => void }
        >
      )["electronAPI"]._trigger("update-downloaded");
    });

    await page.locator("#update-banner-btn").click();

    await expect(page.locator("#update-banner-btn")).toContainText(
      "Restart & Install",
    );
    await expect(page.locator("#update-banner-btn")).toBeEnabled();
    await expect(page.locator("#update-banner-message")).toContainText(
      "Install failed",
    );

    const installCalls = await page.evaluate(
      () =>
        ((window as unknown as Record<string, unknown>)[
          "__installUpdateCalls"
        ] as number | undefined) || 0,
    );

    expect(installCalls).toBe(1);
  });

  test("download shows progress, a failure offers Retry, and Retry can succeed", async ({
    page,
  }) => {
    const trigger = (event: string, data?: unknown) =>
      page.evaluate(
        ([e, d]) =>
          (
            window as unknown as Record<
              string,
              { _trigger: (event: string, data?: unknown) => void }
            >
          )["electronAPI"]._trigger(e as string, d),
        [event, data] as const,
      );
    const message = page.locator("#update-banner-message");
    const button = page.locator("#update-banner-btn");
    const banner = page.locator("#update-notification-banner");

    await trigger("update-available", { version: "0.2.0" });
    await button.click();
    await trigger("update-download-progress", {
      percent: 42,
      transferred: 12.3e6,
      total: 29.1e6,
    });
    await expect(message).toHaveText(
      "Downloading update… 42% (12.3 of 29.1 MB)",
    );
    await expect(button).toBeDisabled();

    await trigger("update-error", { message: "net::ERR_CONNECTION_RESET" });
    await expect(message).toHaveText(
      "Download failed: net::ERR_CONNECTION_RESET",
    );
    await expect(banner).toHaveClass("alert alert-error");
    await expect(button).toHaveText("Retry");
    await expect(button).toBeEnabled();

    await button.click();
    await expect(button).toBeDisabled();
    await expect(banner).toHaveClass("alert alert-info");
    expect(
      await page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>)[
            "__startUpdateDownloadCalls"
          ],
      ),
    ).toBe(2);

    await trigger("update-downloaded");
    await expect(button).toHaveText("Restart & Install");
    await expect(button).toBeEnabled();
  });

  test("banner persists across HTMX navigation", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/days");
    // Widen the response-to-swap gap so the swap is always still in flight below.
    await page.evaluate(() => {
      (
        window as unknown as { htmx: { config: { defaultSwapDelay: number } } }
      ).htmx.config.defaultSwapDelay = 1000;
    });

    await page.evaluate(() =>
      (
        window as unknown as Record<
          string,
          { _trigger: (event: string, data: unknown) => void }
        >
      )["electronAPI"]._trigger("update-available", { version: "0.2.0" }),
    );

    // Navigate to another page via HTMX
    await withHtmxSwap(page, async () => {
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/api/transactions")),
        page
          .getByTestId("nav-bar")
          .getByTestId("nav-item-transactions")
          .click(),
      ]);
    });

    await expect(page.getByTestId("page-name")).toHaveText("Transactions");

    // Banner must still be visible — it lives on document.body, not in #main
    const banner = page.locator("#update-notification-banner");
    await expect(banner).toBeVisible();
  });
});
