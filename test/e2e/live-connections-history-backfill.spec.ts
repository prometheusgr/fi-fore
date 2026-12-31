import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled view, shared with the server
const { generateLiveConnectionsContent } = require("../../dist/views/LiveConnectionsView");

const CONNECTION = {
  id: 1,
  account_id: 7,
  provider: "simplefin",
  external_account_id: "ACT-CHK",
  sync_status: "connected",
  last_synced_at: "2026-11-08 09:00:00",
  last_attempted_at: "2026-11-08 09:00:00",
  last_error: null,
  account_name: "Joint Checking",
  bank_name: null,
};

const NOW = new Date("2026-11-09T15:00:00Z");
const CONTENT_PATH = "/api/live-connections";

// The backfill state lives on the server's rows, so the page is answered with each state's rendered view.
async function showState(page: Page, connection: Record<string, unknown>, earliest: string): Promise<void> {
  const body = generateLiveConnectionsContent({
    connected: true,
    connections: [{ ...CONNECTION, ...connection }],
    historyRanges: { 7: { earliest, latest: "2026-11-07" } },
    now: NOW,
  });
  await page.route((url) => url.pathname === CONTENT_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body }));
  await page.goto(CONTENT_PATH);
}

test.describe("Live Connections history backfill (#1146)", () => {
  test("while the bank may hold more, the row shows how far back it goes", async ({ page }) => {
    await showState(page, { history_complete: 0 }, "2026-03-09");

    await expect(page.getByTestId("account-history-range-7")).toContainText("History: Mar 2026 → today");
    await expect(page.getByTestId("account-add-history-7")).toHaveText("Add older history");
  });

  test("once the bank has no more, the row says so and Older? opens the CSV import for the account", async ({ page }) => {
    await showState(page, { history_complete: 1 }, "2025-03-04");

    await expect(page.getByTestId("account-history-range-7")).toContainText("History complete · earliest Mar 2025 ·");
    const older = page.getByTestId("account-add-history-7");
    await expect(older).toHaveText("Older? Import a CSV");
    await expect(older).toHaveAttribute("href", "/api/import?option=csv&account=7");
  });
});
