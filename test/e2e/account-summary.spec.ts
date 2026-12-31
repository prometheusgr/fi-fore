import type { Locator, Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");

const SYNC_PATH = "/api/live-connections/simplefin/sync";

interface SeededAccounts {
  checking: number;
  savings: number;
  visa: number;
  brokerage: number;
}

function withDb<T>(dbPath: string, work: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return work(db);
  } finally {
    db.close();
  }
}

function clearAccounts(dbPath: string): void {
  withDb(dbPath, (db) => {
    db.exec("DELETE FROM reconciliation_matches; DELETE FROM transactions; DELETE FROM accounts;");
  });
}

function seedAccounts(dbPath: string): SeededAccounts {
  clearAccounts(dbPath);
  return withDb(dbPath, (db) => {
    const add = db.prepare("INSERT INTO accounts (name, account_type) VALUES (?, ?)");
    const ids = {
      checking: Number(add.run("Checking", "cash").lastInsertRowid),
      savings: Number(add.run("Savings", "cash").lastInsertRowid),
      visa: Number(add.run("Visa", "credit").lastInsertRowid),
      brokerage: Number(add.run("Brokerage", "investment").lastInsertRowid),
    };
    const tx = db.prepare(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, 'Uncategorized')",
    );
    tx.run("2026-01-02", "Checking", "Paycheck in checking", 1000);
    tx.run("2026-01-03", "Checking", "Coffee in checking", -4.5);
    tx.run("2026-01-04", "Savings", "Interest in savings", 250);
    tx.run("2026-01-05", "Visa", "Dinner on visa", -60);
    tx.run("2026-01-06", "Brokerage", "Deposit to brokerage", 2000);
    return ids;
  });
}

const sidePanel = (page: Page) => page.locator(".page-body").getByTestId("nav-account-summary");

async function openDays(page: Page): Promise<void> {
  await page.goto("/days");
  await expect(sidePanel(page).getByTestId("account-summary")).toBeVisible();
}

test.describe("Sidebar account summary (#1073)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
  });

  test("shows Cash, Cards and Investment totals on a full page load and after a swap of #main", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    await openDays(page);

    const panel = page.locator(".page-body").getByTestId("nav-account-summary");
    const summary = panel.getByTestId("account-summary");
    await expect(summary.getByTestId("account-summary-group-cash")).toContainText("Cash");
    await expect(summary.getByTestId("account-summary-group-cash")).toContainText("$1,246");
    await expect(summary.getByTestId("account-summary-group-credit")).toContainText("-$60");
    await expect(summary.getByTestId("account-summary-group-investment")).toContainText("$2,000");

    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-item-month").click());
    await expect(page.getByTestId("nav-bar").getByTestId("nav-item-month")).toHaveAttribute("aria-current", "page");
    await expect(panel.getByTestId("account-summary-group-cash")).toContainText("$1,246");
  });

  test("expands a group, and an account row opens Transactions filtered to that account", async ({ page, workerDbPath }) => {
    const ids = seedAccounts(workerDbPath);
    await openDays(page);

    const cash = sidePanel(page).getByTestId("account-summary-group-cash");
    await expect(cash.getByTestId(`account-summary-row-${ids.checking}`)).toBeHidden();
    await cash.locator("summary").click();
    const row = cash.getByTestId(`account-summary-row-${ids.checking}`);
    await expect(row).toBeVisible();
    await expect(row).toContainText("Checking");
    await expect(row).toContainText("$996");
    await expect(cash.getByTestId(`account-summary-row-${ids.savings}`)).toContainText("$250");

    await withHtmxSwap(page, () => row.click());
    await expect(page).toHaveURL(new RegExp(`/api/transactions\\?accountId=${ids.checking}$`));
    await expect(page.getByText("Paycheck in checking")).toBeVisible();
    await expect(page.getByText("Interest in savings")).toHaveCount(0);
    await expect(page.getByText("Dinner on visa")).toHaveCount(0);
    await expect(page.locator("#account")).toHaveValue("Checking");
  });

  test("keeps every balance in the text color and flags only a cash balance below zero (#1600)", async ({ page, workerDbPath }) => {
    const ids = seedAccounts(workerDbPath);
    withDb(workerDbPath, (db) => {
      db.prepare(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Big transfer', -400, 'Uncategorized')",
      ).run();
    });
    await openDays(page);

    const neutral = await sidePanel(page).getByTestId("account-summary-group-investment").locator(".account-summary-total .account-summary-amount").evaluate((el) => getComputedStyle(el).color);
    await sidePanel(page).getByTestId("account-summary-group-cash").locator("summary").click();
    const savings = sidePanel(page).getByTestId(`account-summary-row-${ids.savings}`);
    await expect(savings).toContainText("-$150");
    expect(await savings.locator(".account-summary-amount").evaluate((el) => getComputedStyle(el).color)).toBe(neutral);
    await expect(sidePanel(page).getByTestId(`account-summary-flag-${ids.savings}`)).toHaveAttribute("title", "Below zero");
    await expect(sidePanel(page).getByTestId(`account-summary-flag-${ids.savings}`)).toContainText("●");

    await sidePanel(page).getByTestId("account-summary-group-credit").locator("summary").click();
    await expect(sidePanel(page).getByTestId("account-summary-group-credit")).toContainText("-$60");
    await expect(sidePanel(page).getByTestId(`account-summary-flag-${ids.visa}`)).toHaveCount(0);
  });

  test("does not show a visible balance-basis callout", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    await openDays(page);

    await expect(sidePanel(page).getByTestId("account-summary-basis")).toHaveCount(0);
  });

  test("an empty household gets one line pointing at account setup, not zero totals", async ({ page, workerDbPath }) => {
    clearAccounts(workerDbPath);
    await openDays(page);

    const summary = sidePanel(page).getByTestId("account-summary");
    await expect(summary.getByTestId("empty-state")).toBeVisible();
    await expect(summary.getByTestId("empty-state-action")).toHaveAttribute("href", "/api/accounts");
    await expect(summary.locator("[data-testid^='account-summary-group-']")).toHaveCount(0);
    await expect(summary).not.toContainText("$0");
  });

  test("refreshes after a sync without a reload", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    withDb(workerDbPath, (db) => {
      db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
      // Sync now shows once SimpleFIN brings an account (#2475).
      db.prepare(
        "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at) VALUES ((SELECT id FROM accounts WHERE name = 'Checking' LIMIT 1), 'simplefin', 'ACT-1', 'connected', '2026-01-07 12:00:00')",
      ).run();
    });
    // Real SimpleFIN is off limits: the stub lands a synced row, as a sync would, then answers.
    await page.route((url) => url.pathname === SYNC_PATH, async (route) => {
      withDb(workerDbPath, (db) => {
        db.prepare(
          "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Synced deposit', 100, 'Uncategorized')",
        ).run();
      });
      await route.fulfill({ status: 200, contentType: "text/html", body: "<p>Synced.</p>" });
    });
    await page.goto("/api/import");
    await expect(sidePanel(page).getByTestId("account-summary-group-cash")).toContainText("$1,246");

    const refreshed = page.waitForResponse((resp) => new URL(resp.url()).pathname === "/api/account-summary");
    await page.getByTestId("import-hub-sync-now").click();
    await refreshed;
    await expect(sidePanel(page).getByTestId("account-summary-group-cash")).toContainText("$1,346");
  });
});

test.describe("One-line account rows in the sidebar (#1439, #1598)", () => {
  const LONG_NAME = "Joint Checking - Chase";
  const VERY_LONG_NAME = "Household Emergency Fund Savings Account at the Credit Union of Greater Springfield";

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
  });

  function addAccount(dbPath: string, name: string, type: string): number {
    return withDb(dbPath, (db) => Number(db.prepare("INSERT INTO accounts (name, account_type) VALUES (?, ?)").run(name, type).lastInsertRowid));
  }

  async function openCash(page: Page) {
    await openDays(page);
    const cash = sidePanel(page).getByTestId("account-summary-group-cash");
    await cash.locator("summary").click();
    return cash;
  }

  async function expectOneLine(row: Locator): Promise<void> {
    const name = row.locator(".account-summary-name");
    const amount = row.locator(".account-summary-amount");
    const nameBox = (await name.boundingBox())!;
    const amountBox = (await amount.boundingBox())!;
    const lineHeight = await name.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.2);
    expect(nameBox.height).toBeLessThanOrEqual(lineHeight + 1);
    expect(Math.abs(amountBox.y + amountBox.height / 2 - (nameBox.y + nameBox.height / 2))).toBeLessThanOrEqual(2);
    expect(amountBox.x).toBeGreaterThanOrEqual(nameBox.x + nameBox.width);
  }

  async function expectAlignedRightEdges(group: Locator): Promise<void> {
    const edge = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return box.x + box.width;
    };
    const total = await edge(group.locator(".account-summary-total .account-summary-amount"));
    const rows = group.locator(".account-summary-row .account-summary-amount");
    expect(await rows.count()).toBeGreaterThan(0);
    for (const amount of await rows.all()) {
      expect(Math.abs((await edge(amount)) - total)).toBeLessThanOrEqual(1);
    }
  }

  test("a long name stays on one line, ends in an ellipsis and keeps its full text in the account card", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    const id = addAccount(workerDbPath, VERY_LONG_NAME, "cash");
    const cash = await openCash(page);

    const row = cash.getByTestId(`account-summary-row-${id}`);
    await row.hover();
    await expect(cash.getByTestId(`account-summary-card-${id}`).locator(".account-card-name")).toHaveText(VERY_LONG_NAME);
    await expectOneLine(row);
    const name = row.locator(".account-summary-name");
    await expect(name).toHaveCSS("text-overflow", "ellipsis");
    await expect(name).toHaveCSS("white-space", "nowrap");
    expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  });

  test("a row's name is 14px in the text color, its source glyph under the group icon, amount in tabular digits", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    const id = addAccount(workerDbPath, LONG_NAME, "cash");
    const cash = await openCash(page);

    const row = cash.getByTestId(`account-summary-row-${id}`);
    const name = row.locator(".account-summary-name");
    const styles = await name.evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--text-color)";
      document.body.appendChild(probe);
      const textColor = getComputedStyle(probe).color;
      probe.remove();
      return { size: getComputedStyle(el).fontSize, color: getComputedStyle(el).color, textColor };
    });
    expect(styles.size).toBe("14px");
    expect(styles.color).toBe(styles.textColor);
    const iconBox = (await cash.locator("summary .nav-icon").boundingBox())!;
    const glyphBox = (await cash.getByTestId(`account-summary-source-${id}`).boundingBox())!;
    expect(Math.abs(glyphBox.x - iconBox.x)).toBeLessThanOrEqual(1);
    expect((await name.boundingBox())!.x).toBeGreaterThanOrEqual(glyphBox.x + glyphBox.width);
    await expect(row.locator(".account-summary-amount")).toHaveCSS("font-variant-numeric", "tabular-nums");
  });

  test("the chevron sits left of the group label, so the total is the header's last element", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    const cash = await openCash(page);
    const chevron = (await cash.locator("summary .account-summary-chevron").boundingBox())!;
    const label = (await cash.locator("summary .account-summary-label").boundingBox())!;
    const amount = (await cash.locator("summary .account-summary-amount").boundingBox())!;
    expect(chevron.x + chevron.width).toBeLessThanOrEqual(label.x);
    expect(amount.x).toBeGreaterThanOrEqual(label.x + label.width - 1);
  });

  test("group totals and row amounts share one right edge in the sidebar", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    addAccount(workerDbPath, VERY_LONG_NAME, "cash");
    const cash = await openCash(page);
    await expectAlignedRightEdges(cash);
  });

});

test.describe("Account freshness in the row's card (#1440, #2382)", () => {
  test.use({ timezoneId: "America/New_York" });

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
  });

  function markSynced(dbPath: string, accountId: number): void {
    withDb(dbPath, (db) => {
      db.prepare(
        "INSERT INTO bank_live_connections (account_id, provider, external_account_id, last_synced_at, sync_status) VALUES (?, 'simplefin', 'e2e-visa', CURRENT_TIMESTAMP, 'connected')",
      ).run(accountId);
    });
  }

  test("sidebar rows state balance basis, newest transaction and last update", async ({ page, workerDbPath }) => {
    const ids = seedAccounts(workerDbPath);
    withDb(workerDbPath, (db) => {
      db.prepare("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (?, '2026-01-01', 700)").run(ids.savings);
    });
    await openDays(page);
    const cash = sidePanel(page).getByTestId("account-summary-group-cash");
    await cash.locator("summary").click();

    await cash.getByTestId(`account-summary-row-${ids.checking}`).hover();
    const checking = cash.getByTestId(`account-summary-card-${ids.checking}`);
    await expect(checking).toContainText("Checking");
    await expect(checking).toContainText("Balance $995.50 · from transactions");
    await expect(checking).toContainText("Newest transaction Jan 3");
    await expect(checking).toContainText("Last imported today");

    await cash.getByTestId(`account-summary-row-${ids.savings}`).hover();
    await expect(cash.getByTestId(`account-summary-card-${ids.savings}`)).toContainText(/Balance \$[\d,.]+ · bank statement of Jan 1/);
  });

  test("names the live source with the last sync", async ({ page, workerDbPath }) => {
    const ids = seedAccounts(workerDbPath);
    markSynced(workerDbPath, ids.visa);
    await openDays(page);
    const credit = sidePanel(page).getByTestId("account-summary-group-credit");
    await credit.locator("summary").click();
    await credit.getByTestId(`account-summary-row-${ids.visa}`).hover();
    const card = credit.getByTestId(`account-summary-card-${ids.visa}`);
    await expect(card).toContainText("SimpleFIN");
    await expect(card).toContainText("SimpleFIN synced today");
  });
});

test.describe("A balance set to 0 (#1412)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("the sidebar on Home shows the $0 statement balance, not the transaction sum", async ({ page, workerDbPath }) => {
    const ids = seedAccounts(workerDbPath);
    withDb(workerDbPath, (db) => {
      db.prepare("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (?, '2026-01-05', 0)").run(ids.checking);
    });

    await page.goto("/home");
    const home = sidePanel(page).getByTestId("account-summary-group-cash");
    await home.locator("summary").click();
    const row = home.getByTestId(`account-summary-row-${ids.checking}`);

    await expect(row).toContainText("$0");
    await row.hover();
    await expect(home.getByTestId(`account-summary-card-${ids.checking}`)).toContainText("Balance $0.00 · bank statement of Jan 5");
  });
});

test.describe("Spending and Worth sections with net worth (#2736)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
  });

  function addHome(dbPath: string): number {
    return withDb(dbPath, (db) => Number(db.prepare("INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('home', 'Our home', 300000, '2026-11')").run().lastInsertRowid));
  }

  test("splits Cash and Cards from Investment and Owned with a rule, and ends with net worth and its breakdown", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    const homeId = addHome(workerDbPath);
    await openDays(page);

    const sidebar = sidePanel(page);
    const spending = sidebar.getByRole("region", { name: "Spending" });
    const worth = sidebar.getByRole("region", { name: "Worth" });
    await expect(spending.getByTestId("account-summary-group-cash")).toContainText("$1,246");
    await expect(spending.getByTestId("account-summary-group-credit")).toContainText("Cards");
    await expect(worth.getByTestId("account-summary-group-investment")).toContainText("$2,000");
    await expect(worth).toHaveCSS("border-top-style", "solid");

    const owned = worth.getByTestId("account-summary-group-owned");
    await expect(owned.locator("summary")).toContainText("$300,000");
    await owned.locator("summary").click();
    await expect(owned.getByTestId(`account-summary-owned-${homeId}`)).toContainText("Our home");

    // $1,245.50 cash + $2,000 invested + $300,000 owned, less the Visa's $60.
    await expect(worth.getByTestId("account-summary-networth")).toContainText("Net worth");
    await expect(worth.getByTestId("account-summary-networth")).toContainText("$303,186");
    await expect(worth.getByTestId("account-summary-networth-breakdown")).toHaveText("Own $303,246 · Owe $60");
  });

  test("a household with only cash and cards sees no Worth section or net worth", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    withDb(workerDbPath, (db) => db.exec("DELETE FROM transactions WHERE account_id IN (SELECT id FROM accounts WHERE account_type = 'investment'); DELETE FROM accounts WHERE account_type = 'investment';"));
    await openDays(page);

    const sidebar = sidePanel(page);
    await expect(sidebar.getByRole("region", { name: "Spending" })).toBeVisible();
    await expect(sidebar.getByTestId("account-summary-worth")).toHaveCount(0);
    await expect(sidebar.getByTestId("account-summary-networth")).toHaveCount(0);
  });
});

test.describe("Account summary in the phone More menu (#1090)", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
  });

  test("More opens the same totals and breakdown as the sidebar, with 44px targets and no horizontal scroll", async ({ page, workerDbPath }) => {
    const ids = seedAccounts(workerDbPath);
    await page.goto("/days");
    const bar = page.getByTestId("nav-bottom-bar");
    await bar.getByTestId("nav-more-toggle").click();

    const summary = bar.getByTestId("nav-more-menu").getByTestId("account-summary");
    await expect(summary.getByTestId("account-summary-group-cash")).toContainText("$1,246");
    await expect(summary.getByTestId("account-summary-group-credit")).toContainText("-$60");
    await expect(summary.getByTestId("account-summary-group-investment")).toContainText("$2,000");
    const sidebarTotals = await sidePanel(page).locator(".account-summary-total").allTextContents();
    expect((await summary.locator(".account-summary-total").allTextContents()).map((t) => t.trim())).toEqual(sidebarTotals.map((t) => t.trim()));

    const cash = summary.getByTestId("account-summary-group-cash");
    expect((await cash.locator("summary").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await cash.locator("summary").click();
    const row = cash.getByTestId(`account-summary-row-${ids.checking}`);
    await expect(row).toContainText("$996");
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await withHtmxSwap(page, () => row.click());
    await expect(page).toHaveURL(new RegExp(String.raw`/api/transactions\?accountId=${ids.checking}$`));
    await expect(page.getByText("Paycheck in checking")).toBeVisible();
    await expect(page.getByText("Interest in savings")).toHaveCount(0);
  });

  test("a collapsed-rail preference from desktop does not hide the phone breakdown", async ({ page, workerDbPath }) => {
    const ids = seedAccounts(workerDbPath);
    await page.goto("/days");
    await page.evaluate(() => window.localStorage.setItem("fifore.nav.collapsed", "true"));
    await page.reload();
    await page.getByTestId("nav-bottom-bar").getByTestId("nav-more-toggle").click();
    const cash = page.getByTestId("nav-more-menu").getByTestId("account-summary-group-cash");
    await cash.locator("summary").click();
    await expect(cash.getByTestId(`account-summary-row-${ids.checking}`)).toBeVisible();
    await expect(cash.locator("summary > .nav-label").last()).toBeVisible();
  });

  test("desktop does not load a second summary", async ({ page, workerDbPath }) => {
    seedAccounts(workerDbPath);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openDays(page);
    await expect(page.getByTestId("nav-more-account-summary")).toBeEmpty();
    await expect(sidePanel(page).getByTestId("account-summary")).toHaveCount(1);
  });
});

test.describe("Account flags in the sidebar (#1600)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
  });

  interface FlaggedAccounts extends SeededAccounts {
    stale: number;
    never: number;
    reauth: number;
  }

  // The seeded four have rows landed today, so they are quiet; these three each need attention.
  function seedFlagged(dbPath: string): FlaggedAccounts {
    const ids = seedAccounts(dbPath);
    return withDb(dbPath, (db) => {
      const add = db.prepare("INSERT INTO accounts (name, account_type, last_imported_at) VALUES (?, 'cash', NULL)");
      const stale = Number(add.run("Old Savings").lastInsertRowid);
      // Exactly 12 days back from now, stored as UTC like CURRENT_TIMESTAMP, so the local day count is 12 in any zone.
      const twelveDaysAgo = new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString().replace("T", " ").slice(0, 19);
      db.prepare("UPDATE accounts SET last_imported_at = ? WHERE id = ?").run(twelveDaysAgo, stale);
      const never = Number(add.run("New Checking").lastInsertRowid);
      const reauth = Number(add.run("Linked Savings").lastInsertRowid);
      db.prepare(
        "INSERT INTO bank_live_connections (account_id, provider, external_account_id, last_synced_at, sync_status) VALUES (?, 'simplefin', 'e2e-reauth', CURRENT_TIMESTAMP, 'needs_reauth')",
      ).run(reauth);
      return { ...ids, stale, never, reauth };
    });
  }

  test("flags stale, never imported and reauth accounts with a glyph and a word; quiet accounts show nothing", async ({ page, workerDbPath }) => {
    const ids = seedFlagged(workerDbPath);
    await openDays(page);
    const cash = sidePanel(page).getByTestId("account-summary-group-cash");
    await cash.locator("summary").click();

    const flag = (id: number) => cash.getByTestId(`account-summary-flag-${id}`);
    await expect(flag(ids.stale)).toHaveAttribute("title", "Not updated in 12 days");
    await expect(flag(ids.stale)).toHaveAccessibleName("Import CSV Old Savings: not updated in 12 days");
    await expect(flag(ids.never)).toHaveAttribute("title", "Never imported");
    await expect(flag(ids.reauth)).toHaveAttribute("title", "Needs a new SimpleFIN sign-in");
    await expect(flag(ids.reauth)).toHaveAccessibleName("Reconnect SimpleFIN Linked Savings: needs a new SimpleFIN sign-in");
    for (const id of [ids.stale, ids.never, ids.reauth]) await expect(flag(id)).toContainText("⚠");
    await expect(flag(ids.checking)).toHaveCount(0);
    await expect(flag(ids.savings)).toHaveCount(0);

    const colors = await flag(ids.stale).evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--attention)";
      document.body.appendChild(probe);
      const attention = getComputedStyle(probe).color;
      probe.remove();
      return { flag: getComputedStyle(el).color, attention };
    });
    expect(colors.flag).toBe(colors.attention);
  });

  test("the flag opens the account's update action (Import CSV with it picked); the row still opens its transactions", async ({ page, workerDbPath }) => {
    const ids = seedFlagged(workerDbPath);
    await openDays(page);
    const cash = sidePanel(page).getByTestId("account-summary-group-cash");
    await cash.locator("summary").click();

    await withHtmxSwap(page, () => cash.getByTestId(`account-summary-flag-${ids.stale}`).click());
    await expect(page).toHaveURL(new RegExp(String.raw`/api/import\?option=csv&select=${ids.stale}$`));

    await withHtmxSwap(page, () => sidePanel(page).getByTestId(`account-summary-row-${ids.stale}`).click());
    await expect(page).toHaveURL(new RegExp(String.raw`/api/transactions\?accountId=${ids.stale}$`));
  });

  test("a collapsed group counts its flagged accounts beside the label, total still on the rows' right edge", async ({ page, workerDbPath }) => {
    seedFlagged(workerDbPath);
    await openDays(page);
    const cash = sidePanel(page).getByTestId("account-summary-group-cash");
    const count = cash.getByTestId("account-summary-count-cash");
    await expect(count).toBeVisible();
    await expect(count).toHaveText(/3/);
    await expect(count).toHaveAttribute("title", "3 accounts need attention");
    const label = (await cash.locator("summary .account-summary-label").boundingBox())!;
    const countBox = (await count.boundingBox())!;
    const amount = (await cash.locator("summary .account-summary-amount").boundingBox())!;
    expect(countBox.x).toBeGreaterThanOrEqual(label.x + label.width - 1);
    expect(amount.x).toBeGreaterThanOrEqual(countBox.x + countBox.width);
    await expect(sidePanel(page).getByTestId("account-summary-count-credit")).toHaveCount(0);

    await cash.locator("summary").click();
    await expect(count).toBeHidden();
    const rowAmount = (await cash.locator(".account-summary-row .account-summary-amount").first().boundingBox())!;
    expect(Math.abs(rowAmount.x + rowAmount.width - (amount.x + amount.width))).toBeLessThanOrEqual(1);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 360, height: 800 } });

    test("the More menu shows the same flags", async ({ page, workerDbPath }) => {
      const ids = seedFlagged(workerDbPath);
      await page.goto("/days");
      await page.getByTestId("nav-bottom-bar").getByTestId("nav-more-toggle").click();
      const cash = page.getByTestId("nav-more-menu").getByTestId("account-summary-group-cash");
      await expect(cash.getByTestId("account-summary-count-cash")).toHaveText(/3/);
      await cash.locator("summary").click();
      const staleFlag = cash.getByTestId(`account-summary-flag-${ids.stale}`);
      await expect(staleFlag).toHaveAttribute("title", "Not updated in 12 days");
      const target = (await staleFlag.boundingBox())!;
      expect(target.width).toBeGreaterThanOrEqual(44);
      expect(target.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  });
});
