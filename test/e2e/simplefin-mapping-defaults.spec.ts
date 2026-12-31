import type { Page, Route } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateSimpleFinMapping } = require("../../dist/views/LiveConnectionsView");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME, guessAccountType } = require("../../dist/services/SimpleFinSyncService");

const PAGE_PATH = "/api/live-connections";
const ACCOUNTS_PATH = "/api/live-connections/simplefin/accounts";
const LINK_PATH = "/api/live-connections/simplefin/link";

// Ids date from #793, so nothing another spec seeded can match these names.
const ACCOUNTS = [
  { id: "E2E-793-CHK", name: "Everyday Checking", balance: "512.34", guessedType: "cash" },
  { id: "E2E-793-CC", name: "Quicksilver Card", balance: "-88.10", guessedType: "credit" },
  { id: "E2E-793-SAV", name: "Rainy Day Savings", balance: "2000.00", guessedType: "cash" },
];

// Real SimpleFIN is off limits in tests, so Manage accounts answers with the mapping the service's defaults render:
// no name matches, so every row is New account, prefilled with SimpleFIN's name and guessed type (#793).
const MAPPING = generateSimpleFinMapping({
  notices: [],
  rows: ACCOUNTS.map((account) => ({
    ...account,
    balance: Number(account.balance),
    institution: "First Bank",
    selectedAccountId: null,
    suggested: false,
    newAccount: { name: account.name, accountType: account.guessedType },
  })),
  options: [],
});

// "Connected" only checks the secret row exists, so an unreadable one renders the real connected page.
function seedSimpleFinConnection(dbPath: string): void {
  const db = new Database(dbPath);
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
  } finally {
    db.close();
  }
}

function answer(page: Page, path: string, reply: (route: Route) => Promise<void>): Promise<void> {
  return page.route((url) => url.pathname === path, reply);
}

function accountsIn(dbPath: string, ids: string[]): { name: string; account_type: string }[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    const rows = db
      .prepare(
        `SELECT a.name, a.account_type FROM accounts a
           JOIN bank_live_connections c ON c.account_id = a.id
          WHERE c.external_account_id IN (${ids.map(() => "?").join(", ")})
          ORDER BY a.name`,
      )
      .all(...ids) as { name: string; account_type: string }[];
    return rows;
  } finally {
    db.close();
  }
}

test.describe("SimpleFIN mapping defaults to New account (#793)", () => {
  test("on an empty database, linking with the defaults creates one account per SimpleFIN account", async ({
    page,
    workerDbPath,
  }) => {
    seedSimpleFinConnection(workerDbPath);
    await answer(page, ACCOUNTS_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body: MAPPING }));
    await page.goto(PAGE_PATH);
    await withHtmxSwap(page, () => page.getByTestId("simplefin-manage").click());

    // Nothing picked: every row already says New account, prefilled from SimpleFIN.
    for (const account of ACCOUNTS) {
      await expect(page.getByTestId(`simplefin-map-select-${account.id}`)).toHaveValue("new");
      await expect(page.getByTestId(`simplefin-new-name-${account.id}`)).toBeVisible();
      await expect(page.getByTestId(`simplefin-new-name-${account.id}`)).toHaveValue(account.name);
      await expect(page.getByTestId(`simplefin-new-type-${account.id}`)).toBeVisible();
      await expect(page.getByTestId(`simplefin-new-type-${account.id}`)).toHaveValue(account.guessedType);
    }

    // One click, no picks. Linking would sync from SimpleFIN, so the request is checked and answered here.
    const posted: string[] = [];
    await answer(page, LINK_PATH, async (route) => {
      posted.push(route.request().postData() ?? "");
      await route.fulfill({ status: 200, contentType: "text/html", body: MAPPING });
    });
    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());

    const body = new URLSearchParams(posted[0]);
    expect(body.getAll("external_id")).toEqual(ACCOUNTS.map((account) => account.id));
    expect(body.getAll("account_id")).toEqual(ACCOUNTS.map(() => "new"));
    expect(body.getAll("new_name")).toEqual(ACCOUNTS.map((account) => account.name));
    expect(body.getAll("new_type")).toEqual(ACCOUNTS.map((account) => account.guessedType));
  });

  test("linking those defaults creates one account per SimpleFIN account", async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    await answer(page, ACCOUNTS_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body: MAPPING }));
    await page.goto(PAGE_PATH);
    await withHtmxSwap(page, () => page.getByTestId("simplefin-manage").click());

    // The real link route: only the sync after it, which needs SimpleFIN, is answered with a summary.
    const ids = ACCOUNTS.map((account) => account.id);
    await answer(page, "/api/live-connections/simplefin/sync", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: MAPPING }),
    );
    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());

    expect(accountsIn(workerDbPath, ids)).toEqual(
      ACCOUNTS.map((account) => ({ name: account.name, account_type: account.guessedType })).sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    );
  });
});

// Ids date from #1887.
const RETIREMENT = [
  { id: "E2E-1887-401K", name: "Fidelity 401(k)", balance: "180000.00" },
  { id: "E2E-1887-CHK", name: "Everyday Checking", balance: "512.34" },
];

const RETIREMENT_MAPPING = generateSimpleFinMapping({
  notices: [],
  rows: RETIREMENT.map((account) => {
    const guessedType = guessAccountType(Number(account.balance), account.name, "First Bank");
    return {
      ...account,
      balance: Number(account.balance),
      institution: "First Bank",
      guessedType,
      selectedAccountId: null,
      suggested: false,
      newAccount: { name: account.name, accountType: guessedType },
    };
  }),
  options: [],
});

test.describe("SimpleFIN preselects Investment for a retirement account (#1887)", () => {
  test.beforeEach(async ({ page, workerDbPath }) => {
    seedSimpleFinConnection(workerDbPath);
    await answer(page, ACCOUNTS_PATH, (route) => route.fulfill({ status: 200, contentType: "text/html", body: RETIREMENT_MAPPING }));
    await answer(page, "/api/live-connections/simplefin/sync", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: RETIREMENT_MAPPING }),
    );
    await page.goto(PAGE_PATH);
    await withHtmxSwap(page, () => page.getByTestId("simplefin-manage").click());
  });

  test("shows the type beside the balance, Investment for the 401(k) and Cash for the checking", async ({ page }) => {
    await expect(page.getByTestId("simplefin-new-type-E2E-1887-401K")).toBeVisible();
    await expect(page.getByTestId("simplefin-new-type-E2E-1887-401K")).toHaveValue("investment");
    await expect(page.getByTestId("simplefin-new-type-E2E-1887-CHK")).toHaveValue("cash");
  });

  test("links the 401(k) as Investment, not Cash", async ({ page, workerDbPath }) => {
    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());

    expect(accountsIn(workerDbPath, RETIREMENT.map((a) => a.id))).toEqual([
      { name: "Everyday Checking", account_type: "cash" },
      { name: "Fidelity 401(k)", account_type: "investment" },
    ]);
  });

  test("lets the household change the type before linking", async ({ page, workerDbPath }) => {
    await page.getByTestId("simplefin-new-type-E2E-1887-401K").selectOption("cash");
    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());

    expect(accountsIn(workerDbPath, RETIREMENT.map((a) => a.id))).toContainEqual({ name: "Fidelity 401(k)", account_type: "cash" });
  });
});
