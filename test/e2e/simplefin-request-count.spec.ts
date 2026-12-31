import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { seedSimpleFinRequests } from "./helpers/simplefinRequests";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");

const HUB_PATH = "/api/import?option=sync";
const SYNC_PATH = "/api/live-connections/simplefin/sync";

// "Connected" only checks the secret row exists; real SimpleFIN is off limits, so the sync itself fails at the token.
function seedLinkedConnection(dbPath: string): void {
  const db = new Database(dbPath);
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
    const account = db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Joint Checking', 'cash')").run();
    db.prepare(
      "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at, last_attempted_at) VALUES (?, 'simplefin', 'ACT-1', 'connected', datetime('now', '-2 hours'), datetime('now', '-2 hours'))",
    ).run(account.lastInsertRowid);
  } finally {
    db.close();
  }
}

test.describe("SimpleFIN request count beside Sync now (#2441)", () => {
  test("shows the count, keeps Sync now enabled inside the 8-hour window, and counts the sync's request", async ({ page, workerDbPath }) => {
    seedLinkedConnection(workerDbPath);
    seedSimpleFinRequests(workerDbPath, 6);
    await page.goto(HUB_PATH);

    const syncNow = page.getByTestId("import-hub-sync-now");
    await expect(syncNow).toBeEnabled();
    await expect(syncNow).toHaveAccessibleDescription("fi-fore asked SimpleFIN 6 times in the last 24 hours. SimpleFIN expects 24 or fewer.");

    // The server's own request to Bridge is stood in for by the row it would log, written as the sync goes out.
    await page.route((url) => url.pathname === SYNC_PATH, async (route) => {
      seedSimpleFinRequests(workerDbPath, 1);
      await route.continue();
    });
    await withHtmxSwap(page, () => syncNow.click());

    await expect(page.getByTestId("simplefin-request-count")).toHaveText(
      "fi-fore asked SimpleFIN 7 times in the last 24 hours. SimpleFIN expects 24 or fewer.",
    );
  });

  test("at 24 requests Sync now is disabled, with why and when it opens", async ({ page, workerDbPath }) => {
    seedLinkedConnection(workerDbPath);
    seedSimpleFinRequests(workerDbPath, 24);
    await page.goto(HUB_PATH);

    const syncNow = page.getByTestId("import-hub-sync-now");
    await expect(syncNow).toBeDisabled();
    await expect(syncNow).toHaveAccessibleDescription(
      "fi-fore asked SimpleFIN 24 times in the last 24 hours. SimpleFIN expects 24 or fewer, and past that it disables the token: you'd have to reconnect. Sync now opens in 23h.",
    );
  });

  test("after SimpleFIN's warning, Sync now on Bank connections is disabled with that reason", async ({ page, workerDbPath }) => {
    seedLinkedConnection(workerDbPath);
    seedSimpleFinRequests(workerDbPath, 1, { warned: true });
    await page.goto("/api/live-connections");

    await expect(page.getByTestId("simplefin-sync-now")).toBeDisabled();
    await expect(page.getByTestId("simplefin-request-count")).toContainText("SimpleFIN sent a warning, and if requests go on it disables the token");
  });
});
