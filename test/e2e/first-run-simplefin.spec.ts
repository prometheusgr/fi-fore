import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { PURPOSE_LINES } from "../../src/models/PurposeLines";
import { TAGLINE } from "../../src/models/Brand";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateSimpleFinMapping } = require("../../dist/views/LiveConnectionsView");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateFirstRunRatioContent } = require("../../dist/views/FirstRunView");

/**
 * First run leads with SimpleFIN (#795).
 *
 * Every test starts on a migrated empty database: nothing resets onboarding, so a new
 * install must land on Connect your bank by itself (#792). Real SimpleFIN is off limits
 * and no e2e runtime can encrypt the Access URL, so the three bank-facing answers (claim,
 * account list, link and sync) are stubbed here with the views the server renders; the
 * server-side behavior behind them is covered by test/firstRun.simplefin.routes.test.js.
 */

const CONNECT_PATH = "/api/live-connections/simplefin/connect";
const LINK_PATH = "/api/live-connections/simplefin/link";
const TOKEN = Buffer.from("https://bridge.simplefin.org/simplefin/claim/e2e-795").toString("base64");

const ACCOUNTS = [
  { id: "E2E-795-CHK", name: "Everyday Checking", balance: 512.34, guessedType: "cash" },
  { id: "E2E-795-CC", name: "Quicksilver Card", balance: -88.1, guessedType: "credit" },
];

const MAPPING = generateSimpleFinMapping(
  {
    notices: [],
    rows: ACCOUNTS.map((account) => ({
      ...account,
      institution: "First Bank",
      selectedAccountId: null,
      suggested: false,
      newAccount: { name: account.name, accountType: account.guessedType },
    })),
    options: [],
  },
  "first-run",
);

const EMPTY_MAPPING = generateSimpleFinMapping({ notices: [], rows: [], options: [] }, "first-run");

const BUCKETS = [
  { name: "Needs", percentage: 52, amount: 1560, targetPercentage: 50, colorCode: "#2e7d32" },
  { name: "Wants", percentage: 28, amount: 840, targetPercentage: 30, colorCode: "#ef6c00" },
  { name: "Savings", percentage: 20, amount: 600, targetPercentage: 20, colorCode: "#1565c0" },
];

function ratioContent(failedAccounts: string[] = []): string {
  return generateFirstRunRatioContent({
    ratio: {
      months: ["2026-09", "2026-10"],
      monthlyIncome: 4000,
      uncategorizedAmount: 0,
      buckets: BUCKETS,
    },
    planMonth: "2026-10",
    source: { kind: "sync", transactions: 3, accounts: 2 - failedAccounts.length, failedAccounts },
  });
}

const html = (route: Route, body: string, status = 200) =>
  route.fulfill({ status, contentType: "text/html", body });

async function landOnStart(page: Page): Promise<void> {
  await page.goto("/days");
  await expect(page).toHaveURL(/\/first-run$/);
  await expect(page.getByTestId("start-page")).toBeVisible();
}

async function landOnConnect(page: Page): Promise<void> {
  await landOnStart(page);
  await page.getByTestId("first-run-connect-link").click();
  await expect(page).toHaveURL(/\/first-run\/connect$/);
  await expect(page.getByTestId("first-run-connect")).toBeVisible();
}

async function connect(page: Page): Promise<void> {
  await page.getByTestId("first-run-token").fill(TOKEN);
  await withHtmxSwap(page, () => page.getByTestId("first-run-connect-submit").click());
}

test.describe("First run: Connect your bank", () => {
  test("a new install explains itself first: explore, the weekly loop, 50/30/20, then the ways in (#2298)", async ({ page }) => {
    await landOnStart(page);
    await expect(page.getByRole("heading", { level: 1, name: TAGLINE })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explore the sample" })).toBeInViewport();
    await expect(page.getByTestId("how-steps").getByRole("img")).toHaveCount(4);
    await expect(page.getByTestId("how-bucket-savings")).toContainText("Savings, 20%");
    await expect(page.getByTestId("first-run-promise")).toContainText("On this computer only. No fi-fore account, no tracking.");
    await expect(page.getByRole("link", { name: "What leaves this machine ›" })).toHaveAttribute("href", "/api/what-leaves");
    await expect(page.locator(".page-body > .nav-account-summary")).toBeHidden();
  });

  for (const width of [390, 800, 1024, 1280]) {
    test(`the start page fits ${width}px with no sideways scroll (#2298)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await landOnStart(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test("How fi-fore works opens from Setup and leaves first run where it was (#2298)", async ({ page }) => {
    await page.goto("/api/setup");
    await page.getByTestId("setup-link-how-it-works").click();
    await expect(page.getByTestId("how-it-works")).toBeVisible();
    await expect(page.getByTestId("page-name")).toHaveText("How fi-fore works");
    await landOnStart(page);
  });

  test("Back leads from Connect your bank to the start page (#2298)", async ({ page }) => {
    await landOnConnect(page);
    await page.getByTestId("first-run-back").click();
    await expect(page.getByTestId("start-page")).toBeVisible();
  });

  test("a new install links its bank and ends on its own ratio after a token and two clicks", async ({
    page,
  }) => {
    const posts: Record<string, string> = {};
    await page.route(
      (url) => url.pathname === CONNECT_PATH,
      (route) => {
        posts.connect = route.request().postData() ?? "";
        return html(route, MAPPING);
      },
    );
    await page.route(
      (url) => url.pathname === LINK_PATH,
      (route) => {
        posts.link = route.request().postData() ?? "";
        return html(route, ratioContent());
      },
    );

    await landOnConnect(page);
    await expect(page.getByTestId("page-name")).toHaveText("Connect your bank");
    await expect(page.getByTestId("first-run-connect")).toContainText(
      "You pay them about $15/yr; your bank login never reaches fi-fore.",
    );
    await expect(page.getByRole("link", { name: "Get a token at SimpleFIN Bridge" })).toHaveAttribute(
      "href",
      "https://bridge.simplefin.org/",
    );

    // Click 1: Connect. The accounts come back already set to New account — nothing to decide.
    await connect(page);
    const mapping = page.getByTestId("simplefin-mapping");
    await expect(mapping).toBeVisible();
    for (const account of ACCOUNTS) {
      await expect(page.getByTestId(`simplefin-map-select-${account.id}`)).toHaveValue("new");
      await expect(page.getByTestId(`simplefin-new-name-${account.id}`)).toHaveValue(account.name);
    }

    // Click 2: Link accounts and sync.
    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());
    await expect(page.getByTestId("first-run-ratio")).toBeVisible();
    await expect(page.getByTestId("first-run-import-summary")).toHaveText(
      "SimpleFIN synced 3 transactions from 2 accounts.",
    );
    await expect(page.getByTestId("first-run-bucket-needs")).toContainText("52.0%");

    // The routes were told this is first run, and the mapping posted the New account defaults.
    expect(new URLSearchParams(posts.connect).get("surface")).toBe("first-run");
    expect(new URLSearchParams(posts.connect).get("setup_token")).toBe(TOKEN);
    const link = new URLSearchParams(posts.link);
    expect(link.get("surface")).toBe("first-run");
    expect(link.getAll("account_id")).toEqual(["new", "new"]);

    // One primary, and the sync hint is CSV-only.
    await expect(page.locator('[data-testid="first-run-ratio"] .btn-primary')).toHaveCount(1);
    await expect(page.getByTestId("first-run-next-step")).toHaveText("Plan from your charges");
    await expect(page.getByTestId("first-run-next-step")).toHaveAttribute("href", "/days?month=2026-10&tab=review");
    await expect(page.getByTestId("first-run-sync-hint")).toHaveCount(0);
    await expect(page.locator('a[href*="onboarding"]')).toHaveCount(0);
  });

  test("an empty token says what to paste, inline, without leaving the screen", async ({ page }) => {
    await landOnConnect(page);

    // The real route answers: nothing is stubbed, and nothing is sent to SimpleFIN.
    await page.getByTestId("first-run-connect-submit").click();

    await expect(page.getByTestId("simplefin-error")).toContainText("Paste the setup token from SimpleFIN Bridge.");
    await expect(page.getByTestId("first-run-connect")).toBeVisible();
    await expect(page.getByTestId("first-run-connect-submit")).toBeEnabled();
  });

  test("a bad or used token shows the existing error inline and keeps the token", async ({ page }) => {
    await page.route(
      (url) => url.pathname === CONNECT_PATH,
      (route) =>
        html(
          route,
          `<div class="alert alert-error">SimpleFIN didn&#39;t accept this token. Each token works once — create a new one.</div>`,
          502,
        ),
    );
    await landOnConnect(page);

    await page.getByTestId("first-run-token").fill(TOKEN);
    await page.getByTestId("first-run-connect-submit").click();

    await expect(page.getByTestId("simplefin-error")).toContainText("Each token works once");
    await expect(page.getByTestId("first-run-token")).toHaveValue(TOKEN);
    await expect(page.getByTestId("first-run-connect-submit")).toBeEnabled();
  });

  test("Connecting… disables the button while the claim is in flight", async ({ page }) => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === CONNECT_PATH,
      async (route) => {
        await gate;
        await html(route, MAPPING);
      },
    );
    await landOnConnect(page);

    await page.getByTestId("first-run-token").fill(TOKEN);
    await withHtmxSwap(page, async () => {
      await page.getByTestId("first-run-connect-submit").click();
      await expect(page.getByTestId("first-run-connect-submit")).toBeDisabled();
      await expect(page.getByTestId("first-run-connect-submit").getByText("Connecting…")).toBeVisible();
      release();
    });
    await expect(page.getByTestId("simplefin-mapping")).toBeVisible();
  });

  test("Syncing… disables Link accounts and sync while the first sync runs", async ({ page }) => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route((url) => url.pathname === CONNECT_PATH, (route) => html(route, MAPPING));
    await page.route(
      (url) => url.pathname === LINK_PATH,
      async (route) => {
        await gate;
        await html(route, ratioContent());
      },
    );
    await landOnConnect(page);
    await connect(page);

    await page.getByTestId("simplefin-link-and-sync").click();
    await expect(page.getByTestId("simplefin-link-and-sync")).toBeDisabled();
    await expect(page.getByTestId("simplefin-link-and-sync").getByText("Syncing…")).toBeVisible();

    release();
    await expect(page.getByTestId("first-run-ratio")).toBeVisible();
  });

  test("no accounts returned says so and offers Try again", async ({ page }) => {
    await page.route((url) => url.pathname === CONNECT_PATH, (route) => html(route, EMPTY_MAPPING));
    await landOnConnect(page);

    await connect(page);

    await expect(page.getByTestId("first-run-retry-message")).toHaveText(
      "SimpleFIN didn't return any accounts. Add one at SimpleFIN Bridge, then try again.",
    );
    await expect(page.getByTestId("first-run-try-again")).toBeVisible();
  });

  test("some accounts failing keeps the ratio and names them in a warning", async ({ page }) => {
    await page.route((url) => url.pathname === CONNECT_PATH, (route) => html(route, MAPPING));
    await page.route((url) => url.pathname === LINK_PATH, (route) => html(route, ratioContent(["Quicksilver Card"])));
    await landOnConnect(page);
    await connect(page);

    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());

    await expect(page.getByTestId("first-run-ratio")).toBeVisible();
    const warning = page.locator(".alert-warning");
    await expect(warning).toContainText("Quicksilver Card");
    await expect(page.getByTestId("first-run-import-summary")).toHaveText("SimpleFIN synced 3 transactions from 1 account.");
  });

  test("Import a CSV instead opens today's CSV flow at /first-run/csv", async ({ page }) => {
    await landOnConnect(page);

    await page.getByTestId("first-run-csv-link").click();

    await expect(page).toHaveURL(/\/first-run\/csv$/);
    await expect(page.getByTestId("first-run-upload")).toBeVisible();
    await expect(page.locator('a[href*="onboarding"]')).toHaveCount(0);
  });

  test("Skip for now marks onboarding complete and opens Home with Connect your bank waiting", async ({ page }) => {
    await landOnStart(page);

    await page.getByTestId("first-run-skip").click();

    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId("home-page")).toBeVisible();
    await page.goto("/home");
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId("getting-started-step-step-1")).toContainText("Connect your bank");
    await expect(page.getByTestId("getting-started-step-step-1")).toHaveAttribute("href", "/api/import?option=sync");
  });

  test("Import with no accounts says what it is for, above step 1, with SimpleFIN as a way in (#2473)", async ({ page }) => {
    await page.goto("/api/import");

    await expect(page.getByTestId("purpose-line")).toHaveText(PURPOSE_LINES.import);
    await expect(page.getByTestId("import-way-simplefin")).toContainText("SimpleFIN");
  });
});
