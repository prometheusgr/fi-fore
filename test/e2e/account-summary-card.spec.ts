import type { Page } from "@playwright/test";
import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";
import { seedSimpleFinRequests } from "./helpers/simplefinRequests";

interface CardAccounts {
  rainy: number;
  checking: number;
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

// Stored as UTC like CURRENT_TIMESTAMP, exactly N days back, so the local day count holds in any zone.
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().replace("T", " ").slice(0, 19);
}

// A transaction's calendar day, N days back in the local zone.
function localDayAgo(days: number): string {
  const day = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

// Rainy Day Savings: CSV at Ally Bank, 6 days old. Everyday Checking: SimpleFIN, synced an hour ago. Brokerage: a bank with a website.
function seedCardAccounts(dbPath: string): CardAccounts {
  return withDb(dbPath, (db) => {
    db.exec("DELETE FROM reconciliation_matches; DELETE FROM transactions; DELETE FROM bank_live_connections; DELETE FROM accounts; DELETE FROM banks;");
    const bank = db.prepare("INSERT INTO banks (name, url) VALUES (?, ?)");
    const ally = Number(bank.run("Ally Bank", null).lastInsertRowid);
    const chase = Number(bank.run("Chase", null).lastInsertRowid);
    const vanguard = Number(bank.run("Vanguard", "https://vanguard.example/login").lastInsertRowid);
    const add = db.prepare("INSERT INTO accounts (name, account_type, bank_id, last_imported_at) VALUES (?, ?, ?, ?)");
    const rainy = Number(add.run("Rainy Day Savings", "cash", ally, daysAgo(6)).lastInsertRowid);
    const checking = Number(add.run("Everyday Checking", "cash", chase, daysAgo(0)).lastInsertRowid);
    const brokerage = Number(add.run("Brokerage", "investment", vanguard, daysAgo(0)).lastInsertRowid);
    const tx = db.prepare("INSERT INTO transactions (date, account_id, description, amount, category, created_at) VALUES (?, ?, ?, ?, 'Uncategorized', ?)");
    tx.run(localDayAgo(7), rainy, "Interest", 8412.5, daysAgo(6));
    tx.run(localDayAgo(1), checking, "Paycheck", 8722.25, daysAgo(0));
    tx.run(localDayAgo(1), brokerage, "Deposit", 23718, daysAgo(0));
    db.prepare(
      "INSERT INTO bank_live_connections (account_id, provider, external_account_id, last_synced_at, sync_status) VALUES (?, 'simplefin', 'e2e-checking', ?, 'connected')",
    ).run(checking, daysAgo(1 / 24));
    return { rainy, checking, brokerage };
  });
}

async function openGroup(page: Page, scope: string, type: string, press: "click" | "tap" = "click") {
  const group = page.getByTestId(scope).getByTestId(`account-summary-group-${type}`);
  await group.locator("summary")[press]();
  return group;
}

test.describe("Sidebar account card: source and update action (#2382)", () => {
  test.use({ timezoneId: "America/New_York" });
  let ids: CardAccounts;

  test.beforeEach(async ({ page, workerDbPath }) => {
    await seedOnboardedHousehold(page);
    await page.evaluate(() => window.localStorage.clear()).catch(() => {});
    ids = seedCardAccounts(workerDbPath);
    await page.goto("/days");
  });

  test("each row shows its source glyph, the word in its name and tooltip", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const rainy = cash.getByTestId(`account-summary-source-${ids.rainy}`);
    await expect(rainy).toBeVisible();
    await expect(rainy).toHaveAttribute("title", "CSV import");
    await expect(rainy).toHaveAccessibleName("Rainy Day Savings: CSV import");
    await expect(cash.getByTestId(`account-summary-source-${ids.checking}`)).toHaveAttribute("title", "SimpleFIN");
    const investment = await openGroup(page, "nav-account-summary", "investment");
    await expect(investment.getByTestId(`account-summary-source-${ids.brokerage}`)).toHaveAttribute("title", "Bank website");
    const glyphBox = (await rainy.locator("svg").boundingBox())!;
    expect(Math.round(glyphBox.width)).toBe(14);
  });

  test("hovering Rainy Day Savings shows CSV import at Ally Bank, last imported 6 days ago, with Import CSV", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const card = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    await expect(card).toBeHidden();

    await cash.getByTestId(`account-summary-row-${ids.rainy}`).hover();
    await expect(card).toBeVisible();
    await expect(card).toContainText("Rainy Day Savings");
    await expect(card).toContainText("CSV import · Ally Bank");
    await expect(card).toContainText("Last imported 6 days ago");
    await expect(card).toContainText("Newest transaction");
    const action = card.getByRole("link", { name: "Import CSV" });
    await expect(action).toBeVisible();

    const box = (await card.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);

    await action.hover();
    await expect(card).toBeVisible();
    await withHtmxSwap(page, () => action.click());
    await expect(page).toHaveURL(new RegExp(String.raw`/api/import\?option=csv&select=${ids.rainy}$`));
    await expect(card).toBeHidden();
  });

  test("the card closes when the pointer leaves, and on Escape while hovered", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const card = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    await cash.getByTestId(`account-summary-row-${ids.rainy}`).hover();
    await expect(card).toBeVisible();
    await page.mouse.move(900, 500);
    await expect(card).toBeHidden();

    await cash.getByTestId(`account-summary-row-${ids.rainy}`).hover();
    await expect(card).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    // Dismissed stays dismissed while the pointer stays on the row.
    await cash.getByTestId(`account-summary-row-${ids.rainy}`).locator(".account-summary-amount").hover();
    await expect(card).toBeHidden();
  });

  test("crossing another row on the way to the open card keeps that card", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const rainyCard = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const checkingCard = cash.getByTestId(`account-summary-card-${ids.checking}`);
    await cash.getByTestId(`account-summary-row-${ids.rainy}`).hover();
    await expect(rainyCard).toBeVisible();
    await page.clock.install();
    await cash.getByTestId(`account-summary-row-${ids.checking}`).hover();
    await rainyCard.getByRole("link", { name: "Import CSV" }).hover();
    await page.clock.runFor(1000);
    await expect(rainyCard).toBeVisible();
    await expect(checkingCard).toBeHidden();

    // Resting on another row switches to its card.
    await cash.getByTestId(`account-summary-row-${ids.checking}`).hover();
    await page.clock.runFor(1000);
    await expect(checkingCard).toBeVisible();
    await expect(rainyCard).toBeHidden();
  });

  test("Escape during a pending switch keeps both cards closed while the pointer rests", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const rainyCard = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const checkingCard = cash.getByTestId(`account-summary-card-${ids.checking}`);
    const checkingRow = cash.getByTestId(`account-summary-row-${ids.checking}`);
    await cash.getByTestId(`account-summary-row-${ids.rainy}`).hover();
    await expect(rainyCard).toBeVisible();
    await page.clock.install();
    await checkingRow.hover();
    await page.keyboard.press("Escape");
    await checkingRow.locator(".account-summary-amount").hover();
    await page.clock.runFor(1000);
    await expect(rainyCard).toBeHidden();
    await expect(checkingCard).toBeHidden();
  });

  test("keyboard focus reaching the open card during a pending switch keeps it", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const rainyCard = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const checkingRow = cash.getByTestId(`account-summary-row-${ids.checking}`);
    await checkingRow.focus();
    await page.keyboard.press("Escape");
    await cash.getByTestId(`account-summary-row-${ids.rainy}`).hover();
    await expect(rainyCard).toBeVisible();
    await page.clock.install();
    await checkingRow.hover();
    await page.keyboard.press("Tab");
    await expect(cash.getByTestId(`account-summary-flag-${ids.rainy}`)).toBeFocused();
    await page.clock.runFor(1000);
    await expect(rainyCard).toBeVisible();
    await expect(cash.getByTestId(`account-summary-card-${ids.checking}`)).toBeHidden();

    // The declined switch leaves nothing behind: after Escape, hover on that row works.
    await page.keyboard.press("Escape");
    await expect(rainyCard).toBeHidden();
    await checkingRow.locator(".account-summary-amount").hover();
    await expect(cash.getByTestId(`account-summary-card-${ids.checking}`)).toBeVisible();
  });

  test("Escape on a keyboard-held card leaves hover working on the row under the pointer", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const rainyCard = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const checkingRow = cash.getByTestId(`account-summary-row-${ids.checking}`);
    const checkingCard = cash.getByTestId(`account-summary-card-${ids.checking}`);
    await cash.getByTestId(`account-summary-source-${ids.rainy}`).focus();
    await page.keyboard.press("Tab");
    await expect(rainyCard).toBeVisible();
    await checkingRow.hover();
    await expect(checkingCard).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(rainyCard).toBeHidden();
    await checkingRow.locator(".account-summary-amount").hover();
    await expect(checkingCard).toBeVisible();
  });

  test("a switch the pointer took back does not hold hover off that row after Escape", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const rainyRow = cash.getByTestId(`account-summary-row-${ids.rainy}`);
    const rainyCard = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const checkingRow = cash.getByTestId(`account-summary-row-${ids.checking}`);
    const checkingCard = cash.getByTestId(`account-summary-card-${ids.checking}`);
    await rainyRow.hover();
    await expect(rainyCard).toBeVisible();
    await page.clock.install();
    await checkingRow.hover();
    await rainyRow.hover();
    await page.clock.runFor(1000);
    await cash.getByTestId(`account-summary-source-${ids.rainy}`).focus();
    await page.keyboard.press("Tab");
    await expect(rainyRow).toBeFocused();
    await checkingRow.hover();
    await page.keyboard.press("Escape");
    await expect(rainyCard).toBeHidden();
    await checkingRow.locator(".account-summary-amount").hover();
    await expect(checkingCard).toBeVisible();
  });

  test("clicking the row opens the account and closes its card", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const card = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const row = cash.getByTestId(`account-summary-row-${ids.rainy}`);
    await row.hover();
    await expect(card).toBeVisible();
    await withHtmxSwap(page, () => row.click());
    await expect(page).toHaveURL(new RegExp(String.raw`/api/transactions\?accountId=${ids.rainy}$`));
    await expect(card).toBeHidden();

    // The pointer still on the row must not bring the card back over the new page.
    await row.locator(".account-summary-amount").hover();
    await expect(card).toBeHidden();

    // The clicked row keeps focus, which must not pin its card open.
    await page.mouse.move(900, 500);
    await row.hover();
    await expect(card).toBeVisible();
    await page.mouse.move(900, 500);
    await expect(card).toBeHidden();
  });

  test("keyboard: focus opens the card, Tab reaches its action, Escape closes it", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const card = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const row = cash.getByTestId(`account-summary-row-${ids.rainy}`);
    await cash.locator("summary").focus();
    for (let i = 0; i < 8 && !(await row.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(row).toBeFocused();
    await expect(card).toBeVisible();
    await expect(cash.getByTestId(`account-summary-source-${ids.rainy}`)).toHaveAttribute("aria-expanded", "true");
    // A screen reader hears what opened: the card's facts, not the name again.
    await expect(row).toHaveAccessibleDescription(/^CSV import · Ally Bank.*Last imported.*Import CSV$/);

    await page.keyboard.press("Tab");
    await expect(card.getByRole("link", { name: "Import CSV" })).toBeFocused();
    // A pointer crossing another row leaves the focused card alone.
    await cash.getByTestId(`account-summary-row-${ids.checking}`).hover();
    await expect(card.getByRole("link", { name: "Import CSV" })).toBeFocused();
    await expect(cash.getByTestId(`account-summary-card-${ids.checking}`)).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await expect(row).toBeFocused();
    // A keyboard Escape with the pointer elsewhere leaves hover working on that row.
    await row.hover();
    await expect(card).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await page.mouse.move(900, 500);

    // The glyph is a disclosure: focus leaves it closed, Enter opens it, Enter again closes it.
    const glyph = cash.getByTestId(`account-summary-source-${ids.rainy}`);
    await page.keyboard.press("Shift+Tab");
    await expect(glyph).toBeFocused();
    await expect(card).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(card).toBeVisible();
    await expect(glyph).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Enter");
    await expect(card).toBeHidden();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(card).toBeHidden();
  });

  test("keyboard focus arriving while the pointer's close is pending keeps the card open", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const card = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const row = cash.getByTestId(`account-summary-row-${ids.rainy}`);
    // Focus waits on the row above, outside Rainy Day Savings, with its card closed.
    await cash.getByTestId(`account-summary-row-${ids.checking}`).focus();
    await page.keyboard.press("Escape");
    await page.clock.install();
    await row.hover();
    await expect(card).toBeVisible();
    await page.mouse.move(900, 500);
    await page.keyboard.press("Tab");
    await expect(cash.getByTestId(`account-summary-flag-${ids.rainy}`)).toBeFocused();
    await page.clock.runFor(1000);
    await expect(card).toBeVisible();
  });

  test("a card whose row scrolls out of the window closes", async ({ page }) => {
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const card = cash.getByTestId(`account-summary-card-${ids.rainy}`);
    const row = cash.getByTestId(`account-summary-row-${ids.rainy}`);
    await cash.getByTestId(`account-summary-source-${ids.rainy}`).focus();
    await page.keyboard.press("Tab");
    await expect(row).toBeFocused();
    await expect(card).toBeVisible();
    // Past the end of the layout the sticky sidebar scrolls away with it.
    await page.evaluate(() => {
      document.body.style.paddingBottom = "4000px";
      window.scrollTo(0, document.body.scrollHeight);
    });
    await expect.poll(() => row.evaluate((el) => el.getBoundingClientRect().bottom <= 0)).toBe(true);
    await expect(card).toBeHidden();
  });

  test("a synced account at SimpleFIN's request limit shows SimpleFIN sync in Nh, disabled with its reason (#2441)", async ({ page, workerDbPath }) => {
    seedSimpleFinRequests(workerDbPath, 24);
    await page.reload();
    const cash = await openGroup(page, "nav-account-summary", "cash");
    await cash.getByTestId(`account-summary-row-${ids.checking}`).hover();
    const card = cash.getByTestId(`account-summary-card-${ids.checking}`);
    await expect(card).toContainText("SimpleFIN · Chase");
    const sync = card.getByRole("button", { name: /^SimpleFIN sync in \d+h$/ });
    await expect(sync).toBeDisabled();
    await expect(sync).toHaveAccessibleDescription("Held so SimpleFIN doesn't disable the token");
  });

  test("an open sidebar past the request guard re-enables Sync when the card opens (#2396, #2441)", async ({ page, workerDbPath }) => {
    seedSimpleFinRequests(workerDbPath, 24);
    await page.reload();
    const cash = await openGroup(page, "nav-account-summary", "cash");
    const card = cash.getByTestId(`account-summary-card-${ids.checking}`);
    const window = card.locator("[data-sync-ready-at]");
    await window.evaluate((el) => el.setAttribute("data-sync-ready-at", String(Date.now() + 5 * 3600 * 1000)));
    await cash.getByTestId(`account-summary-row-${ids.checking}`).hover();
    await expect(card.getByRole("button", { name: "SimpleFIN sync in 5h" })).toBeDisabled();
    await page.mouse.move(900, 500);
    await expect(card).toBeHidden();

    await window.evaluate((el) => el.setAttribute("data-sync-ready-at", String(Date.now() - 1000)));
    await cash.getByTestId(`account-summary-row-${ids.checking}`).hover();
    await expect(card.getByRole("link", { name: "Sync with SimpleFIN", exact: true })).toHaveAttribute("href", "/api/import");
    await expect(card.getByRole("button", { name: /^SimpleFIN sync in/ })).toHaveCount(0);
    await expect(card.getByTestId(`account-summary-card-action-${ids.checking}-disabled-reason`)).toHaveCount(0);
  });

  test("Home's Needs you holds back a stale account's Sync at SimpleFIN's request limit (#2396, #2441)", async ({ page, workerDbPath }) => {
    seedSimpleFinRequests(workerDbPath, 24);
    withDb(workerDbPath, (db) => {
      db.prepare("UPDATE accounts SET last_imported_at = ? WHERE id = ?").run(daysAgo(6), ids.checking);
      db.prepare("UPDATE transactions SET created_at = ? WHERE account_id = ?").run(daysAgo(6), ids.checking);
      db.prepare("UPDATE bank_live_connections SET last_synced_at = ?, last_attempted_at = ? WHERE account_id = ?").run(daysAgo(6), daysAgo(1 / 24), ids.checking);
    });
    await page.goto("/");
    const row = page.getByTestId("home-needs-you-row").filter({ hasText: "Everyday Checking" });
    const action = row.getByTestId("home-needs-you-action");
    await expect(action).toBeDisabled();
    await expect(action).toHaveText(/^SimpleFIN sync in \d+h$/);
    await expect(row.getByRole("link")).toHaveText(["Everyday Checking"]);
    await expect(row).toContainText("held so SimpleFIN doesn't disable the token");
  });

  test.describe("in the desktop app", () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        const w = window as unknown as { __importWindowUrls: (string | undefined)[]; electronAPI: unknown };
        w.__importWindowUrls = [];
        w.electronAPI = { openImportWindow: (url?: string) => (w.__importWindowUrls.push(url), Promise.resolve()) };
      });
      await page.goto("/days");
    });

    const opened = (page: Page) => page.evaluate(() => (window as unknown as { __importWindowUrls: string[] }).__importWindowUrls);

    test("the card's action opens the Import window at the account's option and leaves the main window alone", async ({ page }) => {
      const cash = await openGroup(page, "nav-account-summary", "cash");
      await cash.getByTestId(`account-summary-row-${ids.rainy}`).hover();
      await cash.getByTestId(`account-summary-card-${ids.rainy}`).getByRole("link", { name: "Import CSV" }).click();
      expect(await opened(page)).toEqual([`/api/import?standalone=true&option=csv&select=${ids.rainy}`]);
      await expect(page).toHaveURL(/\/days/);
    });

    test("the row's flag opens the same Import window page", async ({ page }) => {
      const cash = await openGroup(page, "nav-account-summary", "cash");
      await cash.getByTestId(`account-summary-flag-${ids.rainy}`).click();
      expect(await opened(page)).toEqual([`/api/import?standalone=true&option=csv&select=${ids.rainy}`]);
      await expect(page).toHaveURL(/\/days/);
    });

    test("Home's Needs you opens it too", async ({ page }) => {
      await page.goto("/");
      await page.getByTestId("home-needs-you-row").filter({ hasText: "Rainy Day Savings" }).getByRole("link", { name: "Import CSV" }).click();
      expect(await opened(page)).toEqual([`/api/import?standalone=true&option=csv&select=${ids.rainy}`]);
    });
  });

  test("a bank-website account offers Open bank site", async ({ page }) => {
    const investment = await openGroup(page, "nav-account-summary", "investment");
    await investment.getByTestId(`account-summary-row-${ids.brokerage}`).hover();
    const card = investment.getByTestId(`account-summary-card-${ids.brokerage}`);
    await expect(card).toContainText("Bank website · Vanguard");
    await expect(card.getByRole("link", { name: "Open bank site" })).toHaveAttribute("href", `/api/import?option=download&account=${ids.brokerage}`);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test("a tap on the glyph or the flag opens the card; the row still opens the account", async ({ page }) => {
      await page.getByTestId("nav-bottom-bar").getByTestId("nav-more-toggle").tap();
      // A tap, as on a phone: a mouse click would leave the pointer over the rows, and its hover reopens the card (#2427).
      const cash = await openGroup(page, "nav-more-account-summary", "cash", "tap");
      const card = cash.getByTestId(`account-summary-card-${ids.rainy}`);
      const glyph = cash.getByTestId(`account-summary-source-${ids.rainy}`);
      const glyphBox = (await glyph.boundingBox())!;
      expect(glyphBox.width).toBeGreaterThanOrEqual(44);
      expect(glyphBox.height).toBeGreaterThanOrEqual(44);

      await glyph.tap();
      await expect(card).toBeVisible();
      await expect(glyph).toHaveAttribute("aria-expanded", "true");
      await glyph.tap();
      await expect(card).toBeHidden();
      await expect(glyph).toHaveAttribute("aria-expanded", "false");
      await glyph.tap();
      await expect(card).toBeVisible();
      await expect(card).toContainText("CSV import · Ally Bank");
      await card.locator(".account-card-name").tap();
      await expect(card).toBeVisible();
      await expect(card.getByRole("link", { name: "Import CSV" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await glyph.tap();
      await expect(card).toBeHidden();

      const url = page.url();
      await cash.getByTestId(`account-summary-flag-${ids.rainy}`).tap();
      await expect(card).toBeVisible();
      expect(page.url()).toBe(url);

      await withHtmxSwap(page, () => cash.getByTestId(`account-summary-row-${ids.rainy}`).tap());
      await expect(page).toHaveURL(new RegExp(String.raw`/api/transactions\?accountId=${ids.rainy}$`));
    });
  });
});
