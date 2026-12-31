import Database from "better-sqlite3";
import { test, expect } from "./fixtures";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");

const HUB_PATH = "/api/import";
const WIDTHS = [1280, 390];

interface Seed {
  status?: "connected" | "needs_reauth";
  unlinked?: string[];
}

// "Connected" only checks the secret row exists; the link is what SimpleFIN brings, its status what SimpleFIN last reported.
function seedSimpleFin(dbPath: string, { status = "connected", unlinked = [] }: Seed): void {
  const db = new Database(dbPath);
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
    const account = db.prepare("INSERT INTO accounts (name, account_type) VALUES ('Joint Checking', 'cash')").run();
    db.prepare(
      "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at, last_error) VALUES (?, 'simplefin', 'ACT-1', ?, '2026-12-14 13:00:00', ?)",
    ).run(account.lastInsertRowid, status, status === "needs_reauth" ? "SimpleFIN: Authentication required" : null);
    if (unlinked.length > 0) {
      db.prepare("INSERT INTO user_preferences (preference_key, preference_value) VALUES ('simplefin_unlinked_accounts', ?)").run(JSON.stringify(unlinked));
    }
  } finally {
    db.close();
  }
}

test.describe("Import: SimpleFIN named, each problem linked to its fix (#2475)", () => {
  for (const width of WIDTHS) {
    test(`a login that needs signing in again says so and links to SimpleFIN Bridge, at ${width}px`, async ({ page, workerDbPath }) => {
      await page.setViewportSize({ width, height: 900 });
      seedSimpleFin(workerDbPath, { status: "needs_reauth" });
      await page.goto(HUB_PATH);

      const way = page.getByTestId("import-way-simplefin");
      await expect(way.getByRole("heading", { name: "Sync with SimpleFIN" })).toBeVisible();
      const problem = way.locator('[data-problem="reauth"]');
      await expect(problem).toContainText("SimpleFIN can't reach Joint Checking. Sign in again at SimpleFIN Bridge.");
      const reconnect = problem.getByRole("link", { name: /Reconnect at SimpleFIN Bridge/ });
      await expect(reconnect).toBeVisible();
      await expect(reconnect).toHaveAttribute("href", "https://bridge.simplefin.org/");
      await expect(reconnect).toHaveAttribute("target", "_blank");
      await expect(reconnect).toHaveAttribute("rel", "noopener noreferrer");
    });

    test(`SimpleFIN accounts not linked here link to Manage accounts, at ${width}px`, async ({ page, workerDbPath }) => {
      await page.setViewportSize({ width, height: 900 });
      seedSimpleFin(workerDbPath, { unlinked: ["ACT-2", "ACT-3"] });
      await page.goto(HUB_PATH);

      const problem = page.getByTestId("import-way-simplefin").locator('[data-problem="unlinked"]');
      await expect(problem).toContainText("2 SimpleFIN accounts aren't linked to an account here.");
      await problem.getByRole("link", { name: "Link them" }).click();
      await expect(page).toHaveURL(/\/api\/live-connections\?manage=accounts$/);
    });
  }

  test("with SimpleFIN bringing an account, Sync now leads and Choose file steps back", async ({ page, workerDbPath }) => {
    seedSimpleFin(workerDbPath, {});
    await page.goto(HUB_PATH);

    const step = page.getByTestId("import-step-file");
    await expect(step.locator(".btn-primary")).toHaveCount(1);
    await expect(page.getByTestId("import-hub-sync-now")).toHaveClass(/btn-primary/);
    await expect(step.locator(".import-file-button")).toHaveClass(/btn-secondary/);
  });

  test("first time, at 390px: one purpose line and three ways in, none leading", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(HUB_PATH);

    await expect(page.getByTestId("purpose-line")).toHaveCount(1);
    const step = page.getByTestId("import-step-file");
    await expect(step.locator(".btn-primary")).toHaveCount(0);
    await expect(step.getByText("A paid service, about $15/yr, that syncs most US banks for you.")).toBeVisible();
    await expect(step.getByRole("link", { name: /Get a setup token at SimpleFIN Bridge/ })).toHaveAttribute("target", "_blank");
    await expect(page.getByTestId("import-way-download")).toBeVisible();
  });
});
