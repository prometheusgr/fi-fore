import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled view, shared with the server
const { generateLiveConnectionsContent } = require("../../dist/views/LiveConnectionsView");

const base = {
  provider: "simplefin",
  last_synced_at: "2026-10-18 09:00:00",
  last_attempted_at: "2026-10-19 09:00:00",
  bank_name: "First Bank",
};
const CONNECTIONS = [
  { ...base, id: 1, account_id: 7, external_account_id: "ACT-CHK", sync_status: "needs_reauth", last_error: "SimpleFIN: Authentication required", account_name: "Joint Checking" },
  { ...base, id: 2, account_id: 8, external_account_id: "ACT-SAV", sync_status: "connected", last_error: null, account_name: "Savings" },
];
const CONTENT_PATH = "/api/live-connections";

async function showConnections(page: Page, connections: unknown[]): Promise<void> {
  const body = generateLiveConnectionsContent({ connected: true, connections, now: new Date("2026-10-19T15:00:00Z") });
  await page.route((url) => url.pathname === CONTENT_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body }));
  await page.goto(CONTENT_PATH);
}

test.describe("Live Connections re-login (#740)", () => {
  test("a bank needing a sign-in shows it once, on its row, with the Reconnect link (#2475)", async ({ page }) => {
    await showConnections(page, CONNECTIONS);

    await expect(page.getByText("SimpleFIN can't reach First Bank.")).toHaveCount(1);
    await expect(page.getByTestId("connection-needs-reauth-7")).toContainText("SimpleFIN can't reach First Bank. Sign in again at SimpleFIN Bridge.");
    const reconnect = page.getByTestId("simplefin-reconnect-7");
    await expect(reconnect).toHaveAttribute("href", "https://bridge.simplefin.org/");
    await expect(reconnect).toHaveAttribute("target", "_blank");
    await expect(reconnect).toHaveAttribute("rel", "noopener noreferrer");
    await expect(page.getByTestId("sync-fallback-notice-7")).toHaveCount(0);
    await expect(page.getByTestId("connection-needs-reauth-8")).toHaveCount(0);
    await expect(page.getByTestId("simplefin-disconnect")).toBeVisible();
  });

  test("the row links to SimpleFIN Bridge and drops SimpleFIN's raw message (#1048, #2475)", async ({ page }) => {
    await showConnections(page, CONNECTIONS);

    await expect(page.getByTestId("connection-needs-reauth-7").getByRole("link", { name: /Reconnect First Bank at SimpleFIN Bridge/ })).toBeVisible();
    await expect(page.getByTestId("connection-needs-reauth-7")).not.toContainText("Authentication required");
  });

  test("Sync now stays enabled with no countdown when another account synced recently (#1048)", async ({ page }) => {
    const recent = { last_synced_at: "2026-10-19 13:00:00", last_attempted_at: "2026-10-19 13:00:00" };
    await showConnections(page, [CONNECTIONS[0], { ...CONNECTIONS[1], ...recent }]);

    await expect(page.getByTestId("simplefin-sync-now")).toBeEnabled();
  });

  test("a row that needs a new sign-in shows no balance check (#1048)", async ({ page }) => {
    const matches = { status: "matches", difference: 0, staleDays: null, startingBalance: null };
    const body = generateLiveConnectionsContent({
      connected: true,
      connections: CONNECTIONS,
      balanceChecks: { 7: matches, 8: matches },
      now: new Date("2026-10-19T15:00:00Z"),
    });
    await page.route((url) => url.pathname === CONTENT_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body }));
    await page.goto(CONTENT_PATH);

    await expect(page.getByTestId("balance-check-7")).toHaveCount(0);
    await expect(page.getByTestId("balance-check-8")).toHaveText("Matches your bank");
  });

  test("Reconnect opens the institution's page when SimpleFIN supplied one, and the Bridge root otherwise (#741)", async ({ page }) => {
    await showConnections(page, [
      { ...CONNECTIONS[0], org_url: "https://www.firstbank.example/login" },
      { ...CONNECTIONS[0], id: 3, account_id: 9, external_account_id: "ACT-X", account_name: "Other", org_url: "http://insecure.example/" },
    ]);

    await expect(page.getByTestId("simplefin-reconnect-7")).toHaveAttribute("href", "https://www.firstbank.example/login");
    await expect(page.getByTestId("simplefin-reconnect-9")).toHaveAttribute("href", "https://bridge.simplefin.org/");
    await expect(page.getByTestId("simplefin-disconnect")).toBeVisible();
  });

  test("with every bank healthy no SimpleFIN problem shows", async ({ page }) => {
    await showConnections(page, [CONNECTIONS[1]]);

    await expect(page.getByTestId("simplefin-problems")).toHaveCount(0);
  });
});
