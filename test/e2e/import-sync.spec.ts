import type { Page, Route } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateLiveConnectionsContent, generateSimpleFinMapping } = require("../../dist/views/LiveConnectionsView");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");

const HUB_PATH = "/api/import";
const SYNC_PATH = "/api/live-connections/simplefin/sync";
const ACCOUNTS_PATH = "/api/live-connections/simplefin/accounts";
const CONNECT_PATH = "/api/live-connections/simplefin/connect";
const SETUP_TOKEN = Buffer.from("https://bridge.simplefin.org/simplefin/claim/e2e-claim-secret").toString("base64");
const REJECTED = "SimpleFIN didn't accept this token. Each token works once — create a new one.";

// Real SimpleFIN is off limits in tests, so Manage accounts and Connect answer with the mapping the server would render.
const MAPPING = generateSimpleFinMapping({
  notices: [],
  rows: [
    { id: "SF-1", name: "Joint Savings", institution: "First Bank", balance: 1234.5, selectedAccountId: null, suggested: false, guessedType: "cash" },
  ],
  options: [{ id: 7, name: "Savings" }],
});

// "Connected" only checks the secret row exists, so an unreadable one renders the real connected hub; Sync now needs a linked account (#2475).
function seedSimpleFinConnection(dbPath: string, lastSyncedAt: string | null = null): void {
  const db = new Database(dbPath);
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
    const account = db.prepare("INSERT INTO accounts (name, account_type) VALUES (?, 'cash')").run(`Synced Checking ${Date.now()}`);
    db.prepare(
      "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at) VALUES (?, 'simplefin', 'ACT-1', 'connected', ?)",
    ).run(account.lastInsertRowid, lastSyncedAt);
  } finally {
    db.close();
  }
}

async function answer(page: Page, path: string, reply: (route: Route) => Promise<void>): Promise<void> {
  await page.route((url) => url.pathname === path, reply);
}

async function connect(page: Page): Promise<void> {
  await page.getByTestId("simplefin-token-input").fill(SETUP_TOKEN);
  await withHtmxSwap(page, async () => {
    const response = page.waitForResponse((resp) => new URL(resp.url()).pathname === CONNECT_PATH);
    await page.getByTestId("simplefin-connect").click();
    await response;
  });
}

test.describe("Import hub: Sync option, connected (#735)", () => {
  test("shows SimpleFIN's own panel on step 1, next to the file and the bank's site (#2473)", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath, "2026-10-19 13:00:00");
    await page.goto(HUB_PATH);

    const connected = page.getByTestId("import-hub-connected");
    await expect(connected).toBeVisible();
    await expect(page.getByTestId("import-hub-last-synced")).toContainText("SimpleFIN last synced");
    await expect(page.getByTestId("import-hub-sync-now")).toHaveClass(/btn-primary/);
    await expect(page.getByTestId("import-hub-manage")).toBeVisible();
    await expect(connected.getByRole("link", { name: "SimpleFIN connection" })).toHaveAttribute("href", "/api/live-connections");
    await expect(page.getByTestId("import-way-simplefin")).toContainText("SimpleFIN");
    await expect(page.getByTestId("import-way-download")).toBeVisible();
    await expect(page.getByTestId("csv-file-input")).toBeAttached();
    await expect(page.locator("[data-testid='import-step-file'] [onclick], [data-testid='import-step-file'] [onchange]")).toHaveCount(0);
  });

  test("says not synced yet when the connection has never synced", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    await page.goto(HUB_PATH);

    await expect(page.getByTestId("import-hub-last-synced")).toHaveText("SimpleFIN hasn't synced yet");
  });

  test("Manage accounts opens the account mapping without leaving the hub", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    await answer(page, ACCOUNTS_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body: MAPPING }));
    await page.goto(HUB_PATH);

    await withHtmxSwap(page, () => page.getByTestId("import-hub-manage").click());

    await expect(page.getByTestId("simplefin-mapping")).toBeVisible();
    await expect(page).toHaveURL(/\/api\/import$/);
    await expect(page.getByTestId("import-step-file")).toBeVisible();
  });

  test("Sync now carries the hub's surface, so the server answers with the hub's panel", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    await page.goto(HUB_PATH);

    const request = page.waitForRequest((req) => new URL(req.url()).pathname === SYNC_PATH);
    await page.getByTestId("import-hub-sync-now").click();
    expect((await request).postData()).toContain("surface=import");
  });
});

test.describe("Import hub: Sync in the standalone window (#735)", () => {
  test("a sync shows Syncing…, then the result, and Review and reconcile hands off to the main window", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    await page.addInitScript(() => {
      const calls: string[] = [];
      (window as unknown as { __mainWindowCalls: string[] }).__mainWindowCalls = calls;
      (window as unknown as { electronAPI: unknown }).electronAPI = {
        showInMainWindow: (path: string) => {
          calls.push(path);
          return Promise.resolve({ ok: true });
        },
      };
    });
    const body = generateLiveConnectionsContent({
      connected: true,
      connections: [],
      surface: "import",
      standalone: true,
      syncResult: { accounts: [{ accountId: 7, imported: 23, status: "connected" }] },
    });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await answer(page, SYNC_PATH, async (route) => {
      await held;
      await route.fulfill({ status: 200, contentType: "text/html", body });
    });
    await page.goto(`${HUB_PATH}?standalone=true`);

    const syncNow = page.getByTestId("import-hub-sync-now");
    await syncNow.click();
    await expect(syncNow).toBeDisabled();
    await expect(syncNow.locator(".when-busy")).toHaveText("Syncing…");
    await expect(syncNow.locator(".when-busy")).toBeVisible();
    release();

    await expect(page.getByTestId("simplefin-sync-result")).toHaveText("Imported 23 transactions across 1 account.");
    const review = page.getByTestId("import-review-and-reconcile");
    await expect(review).not.toHaveAttribute("hx-get", /.*/);
    await review.click();

    const calls = await page.evaluate(() => (window as unknown as { __mainWindowCalls: string[] }).__mainWindowCalls);
    expect(calls).toEqual(["/days?tab=review"]);
    await expect(page.getByTestId("simplefin-sync-result")).toBeVisible();
  });
});

test.describe("Import hub: CSV twins after a sync (#747)", () => {
  test("the summary counts synced rows that match CSV rows and opens the transactions of the sync's window", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    const body = generateLiveConnectionsContent({
      connected: true,
      connections: [],
      surface: "import",
      syncResult: {
        window: { from: "2026-09-19", to: "2026-10-19" },
        accounts: [{ accountId: 7, imported: 4, status: "connected", matchedCsv: 2 }],
      },
    });
    await answer(page, SYNC_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body }));
    await page.goto(`${HUB_PATH}?surface=import`);

    await withHtmxSwap(page, () => page.getByTestId("import-hub-sync-now").click());

    await expect(page.getByTestId("simplefin-sync-result")).toContainText(
      "2 synced transactions also match rows you imported from CSV.",
    );
    const link = page.getByRole("link", { name: "Check these for a double import." });
    await expect(link).toHaveAttribute("href", "/api/transactions?dateFrom=2026-09-19&dateTo=2026-10-19");
    await withHtmxSwap(page, () => link.click());
    await expect(page).toHaveURL(/\/api\/transactions\?dateFrom=2026-09-19&dateTo=2026-10-19/);
  });

  test("the summary leaves out the CSV note when no synced row matches a CSV row", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    const body = generateLiveConnectionsContent({
      connected: true,
      connections: [],
      surface: "import",
      syncResult: { accounts: [{ accountId: 7, imported: 4, status: "connected", matchedCsv: 0 }] },
    });
    await answer(page, SYNC_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body }));
    await page.goto(`${HUB_PATH}?surface=import`);

    await withHtmxSwap(page, () => page.getByTestId("import-hub-sync-now").click());

    await expect(page.getByTestId("simplefin-sync-result")).toHaveText("Imported 4 transactions across 1 account.");
    await expect(page.getByTestId("simplefin-sync-matched-csv")).toHaveCount(0);
  });
});

test.describe("Import hub: Sync option, not connected (#735)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(HUB_PATH);
    await withHtmxSwap(page, () => page.getByTestId("import-way-simplefin").getByRole("link", { name: "Connect SimpleFIN" }).click());
    await expect(page).toHaveURL(/\/api\/import\?option=sync/);
    await expect(page.getByTestId("simplefin-token-input")).toBeVisible();
  });

  test("the Sync option shows the token form with a way back", async ({ page }) => {
    await expect(page.getByTestId("simplefin-connect")).toBeVisible();
    await expect(page.getByTestId("import-hub-connected")).toHaveCount(0);

    await withHtmxSwap(page, () => page.getByTestId("import-back").click());
    await expect(page.getByTestId("import-step-file")).toBeVisible();
  });

  test("a rejected token shows inline in .alert-error, once, on first load and after HTMX swaps", async ({ page }) => {
    await answer(page, CONNECT_PATH, (route) =>
      route.fulfill({ status: 502, contentType: "text/html", body: `<div class="alert alert-error">${REJECTED.replace("'", "&#39;")}</div>` }),
    );
    for (let pass = 0; pass < 3; pass += 1) {
      await connect(page);
      const error = page.getByTestId("simplefin-error").locator(".alert-error");
      await expect(error).toHaveText(REJECTED);
      await expect(error).toHaveCount(1);
      await withHtmxSwap(page, () =>
        page.evaluate(() =>
          (window as unknown as AppWindow).htmx.ajax("GET", "/api/import?option=sync", { target: "#main", swap: "innerHTML" }),
        ),
      );
      await expect(page.getByTestId("simplefin-token-input")).toBeVisible();
    }
  });

  test("Connect shows Connecting… and is disabled while the claim is in flight", async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await answer(page, CONNECT_PATH, async (route) => {
      await held;
      await route.fulfill({ status: 200, contentType: "text/html", body: MAPPING });
    });

    await page.getByTestId("simplefin-token-input").fill(SETUP_TOKEN);
    const button = page.getByTestId("simplefin-connect");
    await button.click();
    await expect(button).toBeDisabled();
    await expect(button.locator(".when-busy")).toHaveText("Connecting…");
    await expect(button.locator(".when-busy")).toBeVisible();
    await expect(button.locator(".when-idle")).toBeHidden();
    release();
    await expect(page.getByTestId("simplefin-map-row-SF-1")).toBeVisible();
  });

  test("a request that never reaches the server says so inline", async ({ page }) => {
    await answer(page, CONNECT_PATH, (route) => route.abort("connectionrefused"));
    await page.getByTestId("simplefin-token-input").fill(SETUP_TOKEN);
    await page.getByTestId("simplefin-connect").click();

    await expect(page.getByTestId("simplefin-error").locator(".alert-error")).toHaveText(
      "Couldn't reach fi-fore. Check that it's running, then try again.",
    );
    await expect(page.getByTestId("simplefin-connect")).toBeEnabled();
  });
});
