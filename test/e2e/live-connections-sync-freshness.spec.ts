import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled view, shared with the server
const { generateLiveConnectionsContent, generateSyncSummary } = require("../../dist/views/LiveConnectionsView");

const CONNECTION = {
  id: 1,
  account_id: 7,
  provider: "simplefin",
  external_account_id: "ACT-CHK",
  sync_status: "connected",
  last_synced_at: null,
  last_attempted_at: null,
  last_error: null,
  account_name: "Joint Checking",
  bank_name: null,
};

const NOW = new Date("2026-10-19T15:00:00Z");
const CONTENT_PATH = "/api/live-connections";

// The sync state lives on the server's rows, so the page is answered with each state's rendered view.
async function showState(page: Page, connection: Record<string, unknown>, syncResult?: unknown): Promise<void> {
  const body = generateLiveConnectionsContent({
    connected: true,
    connections: [{ ...CONNECTION, ...connection }],
    now: NOW,
    syncResult,
  });
  await page.route((url) => url.pathname === CONTENT_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body }));
  await page.goto(CONTENT_PATH);
}

test.describe("Live Connections sync freshness (#743)", () => {
  test("inside the sync window, Sync now stays enabled: the click is the user's call (#2441)", async ({ page }) => {
    await showState(page, { last_synced_at: "2026-10-19 13:00:00", last_attempted_at: "2026-10-19 13:00:00" });

    await expect(page.getByTestId("simplefin-sync-now")).toBeEnabled();
    // The age is rewritten to the viewer's day, so assert the instant the browser reads, not its label.
    await expect(page.getByTestId("last-synced-7").locator("time[data-local-age]")).toHaveAttribute("datetime", "2026-10-19T13:00:00.000Z");
    await expect(page.getByTestId("last-synced-7")).not.toContainText("Never");
  });

  test("a failed first attempt says Failed with its age instead of Never", async ({ page }) => {
    await showState(page, { sync_status: "error", last_error: "Reconnect.", last_attempted_at: "2026-10-19 14:00:00" });

    const cell = page.getByTestId("last-synced-7");
    await expect(cell).toContainText("Failed");
    await expect(cell).not.toContainText("Never");
    await expect(page.getByTestId("simplefin-sync-now")).toBeEnabled();
  });

  test("a refused sync explains itself instead of reporting an import of zero transactions", async ({ page }) => {
    await showState(page, { last_synced_at: "2026-10-19 13:00:00" }, { accounts: [], skipped: { lastSyncedAt: "2026-10-19 13:00:00" } });

    const skipped = page.getByTestId("simplefin-sync-skipped");
    await expect(skipped).toBeVisible();
    await expect(skipped).toContainText("fi-fore checks SimpleFIN every 8 hours, so there's nothing new yet.");
    await expect(skipped).not.toContainText("Imported");
    await expect(page.getByTestId("simplefin-sync-result")).toHaveCount(0);
  });

  test("SimpleFIN's warning shows as sent, beside the rows it still imported (#2440)", async ({ page }) => {
    const synced = { accountId: 7, status: "connected", imported: 3, duplicates: 0, matchedCsv: 0, invalid: 0 };
    await showState(page, { last_synced_at: "2026-10-19 14:00:00" }, { accounts: [synced], warnings: ["You are making too many requests."] });

    const warning = page.getByTestId("simplefin-sync-warnings");
    await expect(warning).toHaveText("SimpleFIN sent a warning: You are making too many requests.");
    await expect(warning).toHaveClass(/alert-warning/);
    await expect(page.getByTestId("simplefin-sync-result")).toContainText("Imported 3 transactions across 1 account.");
  });

  test.describe("read as the viewer sees it", () => {
    test.use({ timezoneId: "UTC" });

    test("the refused sync's age reads as a sentence once the browser localizes it", async ({ page }) => {
      const summary = generateSyncSummary({ accounts: [], skipped: { lastSyncedAt: "2026-10-19 13:00:00" } });
      await page.clock.setFixedTime(NOW);
      // A real page loads public/local-date.js, which rewrites the age on swap as the viewer reads it.
      await page.goto("/api/transactions");
      await page.evaluate((html) => {
        const main = document.querySelector(".page-content")!;
        main.insertAdjacentHTML("beforeend", html);
        main.dispatchEvent(new CustomEvent("htmx:afterSwap", { bubbles: true, detail: { target: main } }));
      }, summary);

      await expect(page.getByTestId("simplefin-sync-skipped")).toContainText(
        "Synced today. fi-fore checks SimpleFIN every 8 hours, so there's nothing new yet.",
      );
    });
  });
});
