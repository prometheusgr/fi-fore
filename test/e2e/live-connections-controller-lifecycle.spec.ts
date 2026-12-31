import type { Page, Route } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateSimpleFinMapping } = require("../../dist/views/LiveConnectionsView");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");

const PAGE_PATH = "/api/live-connections";
const ACCOUNTS_PATH = "/api/live-connections/simplefin/accounts";

// Real SimpleFIN is off limits in tests, so Manage accounts answers with the mapping the server would render.
const MAPPING = generateSimpleFinMapping({
  notices: [],
  rows: [
    { id: "SF-1", name: "Joint Savings", institution: "First Bank", balance: 1234.5, selectedAccountId: 7, suggested: true, guessedType: "cash" },
    { id: "SF-2", name: "Card", institution: null, balance: -50, selectedAccountId: null, suggested: false, guessedType: "credit" },
  ],
  options: [
    { id: 7, name: "Savings" },
    { id: 8, name: "Visa" },
    { id: 9, name: "Brokerage" },
  ],
});

// No e2e runtime can encrypt a secret, but "connected" only checks the row exists, so the server renders
// its real connected view; anything that decrypts the token gets the real "can't read it" refusal.
function seedSimpleFinConnection(dbPath: string): void {
  const db = new Database(dbPath);
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
  } finally {
    db.close();
  }
}

// unroute matches by identity, so routing and unrouting share one predicate.
const isAccountsRequest = (url: URL): boolean => url.pathname === ACCOUNTS_PATH;

async function answerAccounts(page: Page, answer: (route: Route) => Promise<void> = (route) => route.fulfill({ status: 200, contentType: "text/html", body: MAPPING })): Promise<void> {
  await page.route(isAccountsRequest, answer);
}

async function openMapping(page: Page): Promise<void> {
  await withHtmxSwap(page, async () => {
    const response = page.waitForResponse((resp) => new URL(resp.url()).pathname === ACCOUNTS_PATH);
    await page.getByTestId("simplefin-manage").click();
    await response;
  });
}

async function swapPageAgain(page: Page): Promise<void> {
  await withHtmxSwap(page, () =>
    page.evaluate(() =>
      (window as unknown as AppWindow).htmx.ajax("GET", "/api/live-connections", { target: "#main", swap: "innerHTML" }),
    ),
  );
  await expect(page.getByTestId("simplefin-manage")).toBeVisible();
}

test.describe("Live Connections Controller Lifecycle (#234)", () => {
  test.beforeEach(async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    await answerAccounts(page);
    await page.goto(PAGE_PATH);
    await expect(page.getByTestId("simplefin-manage")).toBeVisible();
  });

  test("controller initializes on first load", async ({ page }) => {
    await expect
      .poll(() => page.evaluate(() => typeof (window as unknown as AppWindow).LiveConnectionsController))
      .toBe("object");
  });

  test("Live Connections controls have no inline handlers", async ({ page }) => {
    const section = page.locator('[data-controller="live-connections"]');
    await expect(section.locator("[onclick], [onchange], [oninput], [onsubmit]")).toHaveCount(0);
    await expect(page.locator(".page-content script:not([src])")).toHaveCount(0);

    await openMapping(page);
    await expect(section.locator("[onclick], [onchange], [oninput], [onsubmit]")).toHaveCount(0);
  });

  test("Cancel on the mapping step returns to the connected view, every time (#712)", async ({ page }) => {
    for (let pass = 0; pass < 2; pass += 1) {
      await openMapping(page);
      await withHtmxSwap(page, () => page.getByTestId("simplefin-mapping-cancel").click());
      await expect(page.getByTestId("simplefin-mapping")).toHaveCount(0);
      await expect(page.getByTestId("simplefin-manage")).toBeVisible();
    }
  });

  test("Manage accounts' failure shows inline in .alert-error, on first load and after HTMX swaps", async ({ page }) => {
    const refusal = "SimpleFIN isn't connected. Connect it from Import, then try again.";
    await answerAccounts(page, (route) => route.fulfill({ status: 400, contentType: "text/html", body: `<div class="alert alert-error">${refusal}</div>` }));
    for (let pass = 0; pass < 3; pass += 1) {
      await openMapping(page);
      const error = page.getByTestId("simplefin-error");
      await expect(error.locator(".alert-error")).toHaveText(refusal);
      await expect(error.locator(".alert-error")).toHaveCount(1);
      await expect(page.getByTestId("simplefin-manage")).toBeEnabled();
      await swapPageAgain(page);
    }
  });

  test("says so inline when the request never reaches the server", async ({ page }) => {
    await answerAccounts(page, (route) => route.abort("connectionrefused"));
    await page.getByTestId("simplefin-manage").click();
    await expect(page.getByTestId("simplefin-error").locator(".alert-error")).toHaveText(
      "Couldn't reach fi-fore. Check that it's running, then try again.",
    );
    await expect(page.getByTestId("simplefin-manage")).toBeEnabled();
  });

  test("the real server's refusal shows inline and leaves Sync now usable", async ({ page }) => {
    await page.unroute(isAccountsRequest);
    await openMapping(page);
    await expect(page.getByTestId("simplefin-error").locator(".alert-error")).toHaveText(
      "Reconnect: this computer can't read the saved SimpleFIN token.",
    );
    await expect(page.getByTestId("simplefin-manage")).toBeEnabled();
  });

  test("Manage accounts shows Loading… and is disabled while the list loads", async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await answerAccounts(page, async (route) => {
      await held;
      await route.fulfill({ status: 200, contentType: "text/html", body: MAPPING });
    });

    await page.getByTestId("simplefin-manage").click();
    await expect(page.getByTestId("simplefin-manage")).toBeDisabled();
    await expect(page.getByTestId("simplefin-manage").locator(".when-busy")).toBeVisible();
    await expect(page.getByTestId("simplefin-manage").locator(".when-busy")).toHaveText("Loading…");
    await expect(page.getByTestId("simplefin-manage").locator(".when-idle")).toBeHidden();
    release();
    await expect(page.getByTestId("simplefin-map-row-SF-1")).toBeVisible();
  });

  test("the mapping asks only which account, no date, after HTMX swaps too (#2173)", async ({ page }) => {
    for (let pass = 0; pass < 2; pass += 1) {
      await openMapping(page);
      const mapping = page.getByTestId("simplefin-mapping");
      await expect(page.getByTestId("simplefin-map-select-SF-1")).toHaveValue("7");
      await expect(page.getByTestId("simplefin-suggested-SF-1")).toHaveText("suggested");
      await expect(mapping.locator('input[type="date"]')).toHaveCount(0);
      await expect(mapping).not.toContainText(/cutover/i);

      await page.getByTestId("simplefin-map-select-SF-1").selectOption("8");
      await expect(mapping.locator('input[type="date"]')).toHaveCount(0);
      await swapPageAgain(page);
    }
  });

  test("New account shows its name and type fields only while chosen, after HTMX swaps too", async ({ page }) => {
    for (let pass = 0; pass < 2; pass += 1) {
      await openMapping(page);
      const select = page.getByTestId("simplefin-map-select-SF-2");
      const name = page.getByTestId("simplefin-new-name-SF-2");
      const type = page.getByTestId("simplefin-new-type-SF-2");
      await expect(select).toHaveValue("");
      await expect(name).toBeHidden();
      await expect(type).toBeHidden();

      await select.selectOption("new");
      await expect(name).toBeVisible();
      await expect(name).toHaveValue("Card");
      await expect(type).toHaveValue("credit");
      await type.selectOption("investment");
      await expect(type).toHaveValue("investment");

      await select.selectOption("");
      await expect(name).toBeHidden();
      await expect(type).toBeHidden();

      await page.getByTestId("simplefin-map-select-SF-1").selectOption("new");
      await expect(page.getByTestId("simplefin-new-type-SF-1")).toHaveValue("cash");
      await page.getByTestId("simplefin-map-select-SF-1").selectOption("7");
      await expect(page.getByTestId("simplefin-new-name-SF-1")).toBeHidden();
      await swapPageAgain(page);
    }
  });

  test("Link accounts and sync sends the mapping the user chose", async ({ page }) => {
    await openMapping(page);
    await page.getByTestId("simplefin-map-select-SF-1").selectOption("");
    await page.getByTestId("simplefin-map-select-SF-2").selectOption("new");
    await page.getByTestId("simplefin-new-name-SF-2").fill("E2E Quicksilver");

    // Linking would sync from SimpleFIN, so only the request is checked and the answer supplied.
    const posted: string[] = [];
    await page.route((url) => url.pathname === "/api/live-connections/simplefin/link", async (route) => {
      posted.push(route.request().postData() ?? "");
      await route.fulfill({ status: 200, contentType: "text/html", body: MAPPING });
    });
    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());

    const body = new URLSearchParams(posted[0]);
    expect(body.getAll("external_id")).toEqual(["SF-1", "SF-2"]);
    expect(body.getAll("account_id")).toEqual(["", "new"]);
    expect(body.getAll("new_name")).toEqual(["Joint Savings", "E2E Quicksilver"]);
    expect(body.has("cutover_date")).toBe(false);
  });

  test("never puts a setup token in HTMX history", async ({ page }) => {
    await openMapping(page);
    await expect(page.getByTestId("simplefin-map-row-SF-1")).toBeVisible();

    const otherPage = page.locator('a.nav-item[hx-push-url="true"]:not([href="/api/live-connections"])').first();
    await withHtmxSwap(page, () => otherPage.dispatchEvent("click"));
    await expect(page).not.toHaveURL(/live-connections/);

    const cache = await page.evaluate(() => localStorage.getItem("htmx-history-cache") ?? "");
    expect(cache).not.toContain("live-connections");
  });
});
