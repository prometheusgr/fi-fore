import Database from "better-sqlite3";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createTransaction, getCurrentMonth } from "./helpers/test-data";
import { seedSimpleFinRequests } from "./helpers/simplefinRequests";

/**
 * #744, #2341: the sidebar sync box's bank age — headline, the bank behind, the next-sync wait.
 * The server runs out of process on this worker's database, so the link is seeded there.
 */

const BOX = '[data-testid="nav-account-summary"] [data-testid="sync-box"]';

function workerDb(workerDbPath: string, seed: (db: Database.Database) => void): void {
  const db = new Database(workerDbPath);
  try {
    seed(db);
  } finally {
    db.close();
  }
}

/** Links an account to SimpleFIN. A success writes both stamps at one instant; a failure moves only the attempt. */
async function linkAccount(
  page: Page,
  workerDbPath: string,
  opts: { syncedAt: string | null; attemptedAt?: string | null; failed?: boolean },
): Promise<void> {
  const res = await page.request.post("/api/accounts", {
    data: { name: "E2E linked checking", account_type: "cash" },
  });
  if (!res.ok()) throw new Error(`Could not create the linked account: HTTP ${res.status()}`);
  const accountId = (await res.json()).data.accountId as number;
  workerDb(workerDbPath, (db) => {
    db.prepare("DELETE FROM bank_live_connections").run();
    db.prepare(
      `INSERT INTO bank_live_connections
         (account_id, provider, external_account_id, sync_status, last_synced_at, last_attempted_at)
       VALUES (?, 'simplefin', 'E2E-744', ?, ?, ?)`,
    ).run(
      accountId,
      opts.failed ? "error" : "connected",
      opts.syncedAt,
      opts.attemptedAt === undefined ? opts.syncedAt : opts.attemptedAt,
    );
  });
}

function unlink(workerDbPath: string): void {
  workerDb(workerDbPath, (db) => db.prepare("DELETE FROM bank_live_connections").run());
}

const toDbTimestamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

const hoursAgo = (hours: number) => toDbTimestamp(Date.now() - hours * 60 * 60 * 1000);

/** Up to `hours` ago, but never before the start of the current UTC day, so "today" holds at any wall-clock time. */
const hoursAgoWithinUtcDay = (hours: number, nowMs = Date.now()) => {
  const startOfUtcDay = nowMs - (nowMs % (24 * 60 * 60 * 1000));
  return toDbTimestamp(Math.max(nowMs - hours * 60 * 60 * 1000, startOfUtcDay));
};

/** A transaction, so the household has data to sync against. */
const seedTransaction = (page: Page) =>
  createTransaction(page, {
    date: `${getCurrentMonth()}-02`,
    description: `E2E sync ${Date.now()}`,
    amount: -12,
  });

/** Run the browser's own local-date pass, as a page load would. */
const localizeAges = (page: Page) =>
  page.evaluate(() => (window as unknown as { LocalDate: { init(): void } }).LocalDate.init());

test.describe("Sync box - bank sync age", () => {
  test.use({ timezoneId: "UTC" });

  test("counts the banks synced, localizes the age, and disables Sync now at SimpleFIN's request limit (#2441)", async ({ page, workerDbPath }) => {
    await seedTransaction(page);
    await linkAccount(page, workerDbPath, { syncedAt: hoursAgoWithinUtcDay(2) });
    seedSimpleFinRequests(workerDbPath, 24);
    await page.goto("/home");

    const box = page.locator(BOX);
    await expect(box).toBeVisible();
    await localizeAges(page);
    await expect(box.getByTestId("sync-box-headline")).toHaveText("SimpleFIN synced today");
    await expect(box.getByTestId("sync-box-behind")).toHaveCount(0);

    const button = box.getByRole("button", { name: "Sync now" });
    await expect(button).toBeDisabled();
    await expect(box.getByTestId("sync-now-disabled-reason")).toHaveText(/^Next SimpleFIN sync in \d{1,2}h$/);
    await expect(button).toHaveAttribute("aria-describedby", "sync-box-status sync-now-disabled-reason");
  });

  test("tells two logins at one bank apart by an account name (#2369)", async ({ page, workerDbPath }) => {
    await seedTransaction(page);
    const accountIds: number[] = [];
    for (const name of ["E2E Personal Checking", "E2E Business Checking", "E2E Business Card"]) {
      const res = await page.request.post("/api/accounts", { data: { name, account_type: "cash" } });
      accountIds.push((await res.json()).data.accountId as number);
    }
    const stale = hoursAgo(24 * 5);
    workerDb(workerDbPath, (db) => {
      db.prepare("DELETE FROM bank_live_connections").run();
      db.prepare("DELETE FROM provider_connections").run();
      const connect = db.prepare("INSERT INTO provider_connections (provider, external_connection_id, name) VALUES ('simplefin', ?, 'Chase')");
      const link = db.prepare(
        `INSERT INTO bank_live_connections (account_id, provider, external_account_id, external_connection_id, sync_status, last_synced_at, last_attempted_at)
         VALUES (?, 'simplefin', ?, ?, 'connected', ?, ?)`,
      );
      connect.run("E2E-2369-a");
      connect.run("E2E-2369-b");
      link.run(accountIds[0], "E2E-2369-1", "E2E-2369-a", stale, stale);
      link.run(accountIds[1], "E2E-2369-2", "E2E-2369-b", stale, stale);
      link.run(accountIds[2], "E2E-2369-3", "E2E-2369-b", stale, stale);
    });
    await page.goto("/home");
    await localizeAges(page);

    const lines = page.locator(BOX).getByTestId("sync-box-behind");
    await expect(lines).toHaveText([
      "Chase (E2E Business Card and 1 more): SimpleFIN synced 5 days ago",
      "Chase (E2E Personal Checking): SimpleFIN synced 5 days ago",
    ]);
  });

  test("names a bank past the threshold in the attention colour", async ({ page, workerDbPath }) => {
    await seedTransaction(page);
    await linkAccount(page, workerDbPath, { syncedAt: hoursAgo(24 * 5) });
    await page.goto("/home");

    const behind = page.locator(BOX).getByTestId("sync-box-behind");
    await localizeAges(page);
    await expect(behind).toHaveText("E2E linked checking: SimpleFIN synced 5 days ago");
    await expect(page.locator(BOX).getByTestId("sync-box-headline")).toHaveText("SimpleFIN last synced 5 days ago");
    await expect(page.locator(BOX).getByRole("button", { name: "Sync now" })).toBeEnabled();

    const [colour, muted] = await Promise.all([
      behind.evaluate((el) => getComputedStyle(el).color),
      page.evaluate(() => {
        const probe = document.createElement("span");
        probe.style.color = "var(--text-muted)";
        document.body.appendChild(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      }),
    ]);
    expect(colour).not.toBe(muted);
  });

  test("says the bank data is not updated when every attempt failed", async ({ page, workerDbPath }) => {
    await seedTransaction(page);
    await linkAccount(page, workerDbPath, { syncedAt: null, attemptedAt: hoursAgo(3), failed: true });
    await page.goto("/home");

    const box = page.locator(BOX);
    await expect(box.getByTestId("sync-box-headline")).toHaveText("SimpleFIN sync failed");
    await expect(box.getByTestId("sync-box-behind")).toHaveText("E2E linked checking: SimpleFIN sync failed · See why");
    // No alert competing with Sync now's own failure panel.
    await expect(box.getByRole("alert")).toBeHidden();
  });

  test("offers Import, with the import's age, without a SimpleFIN link", async ({ page, workerDbPath }) => {
    await seedTransaction(page);
    unlink(workerDbPath);
    await page.goto("/home");

    const box = page.locator(BOX);
    await localizeAges(page);
    await expect(box.getByTestId("sync-box-headline")).toHaveText("Imported today");
    await expect(box.getByRole("button", { name: "Import" })).toBeEnabled();
    await expect(box.getByTestId("sync-now-disabled-reason")).toHaveCount(0);
  });
});
