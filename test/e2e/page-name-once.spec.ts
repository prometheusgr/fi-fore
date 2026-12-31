import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateSimpleFinMapping } = require("../../dist/views/LiveConnectionsView");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateFirstRunRatioContent } = require("../../dist/views/FirstRunView");

// #2386: the app bar's h1 is the page name; no page repeats it as a heading of its own.
const PAGES = [
  "/api/accounts",
  "/api/backup",
  "/budget-rules/config",
  "/api/categories",
  "/api/live-connections",
  "/api/scenarios",
  "/api/transactions",
  "/api/forecasts",
  "/api/forecasts/goals",
  "/api/forecasts/recurring",
  "/api/forecasts/import",
  "/api/reconciliation",
  "/api/setup",
  "/api/about",
  "/api/how-it-works",
  "/api/what-leaves",
  "/api/bank-setup",
  "/api/import",
];

const norm = (s: string) => s.replace(/[^a-z0-9]+/gi, " ").trim().toLowerCase();

async function expectNamedOnce(page: Page): Promise<void> {
  await expect(page.locator("h1")).toHaveCount(1);
  const name = norm(await page.getByTestId("page-name").innerText());
  const repeats: string[] = [];
  for (const heading of await page.locator("h1:not([data-testid=page-name]), h2, h3").all()) {
    if (!(await heading.isVisible())) continue;
    const text = norm(await heading.innerText());
    if (text === name) repeats.push(text);
  }
  expect(repeats, "headings that repeat the app bar's page name").toEqual([]);
}

test.describe("Each page names itself once, in the app bar (#2386)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  for (const url of PAGES) {
    test(`${url}: one h1, the name is not repeated as a heading`, async ({ page }) => {
      const response = await page.goto(url);
      test.skip(!response || response.status() >= 400, `${url} is not a page here`);
      await expectNamedOnce(page);
    });
  }
});

// #2399: the first-run hero lines are h2s under the app bar's h1.
test.describe("First-run screens name themselves once, in the app bar (#2399)", () => {
  const LINK_PATH = "/api/live-connections/simplefin/link";
  const CONNECT_PATH = "/api/live-connections/simplefin/connect";
  const TOKEN = Buffer.from("https://bridge.simplefin.org/simplefin/claim/e2e-2399").toString("base64");
  const MAPPING = generateSimpleFinMapping(
    {
      notices: [],
      rows: [
        {
          id: "E2E-2399",
          name: "Everyday Checking",
          balance: 512.34,
          guessedType: "cash",
          institution: "First Bank",
          selectedAccountId: null,
          suggested: false,
          newAccount: { name: "Everyday Checking", accountType: "cash" },
        },
      ],
      options: [],
    },
    "first-run",
  );
  const RATIO = generateFirstRunRatioContent({
    ratio: {
      months: ["2026-09", "2026-10"],
      monthlyIncome: 4000,
      uncategorizedAmount: 0,
      buckets: [{ name: "Needs", percentage: 50, amount: 2000, targetPercentage: 50, colorCode: "#2e7d32" }],
    },
    planMonth: "2026-10",
    source: { kind: "sync", transactions: 3, accounts: 1, failedAccounts: [] },
  });

  test("The start page, then Connect your bank, then Link your accounts, then Your ratio", async ({ page }) => {
    await page.route((url) => url.pathname === CONNECT_PATH, (route) =>
      route.fulfill({ contentType: "text/html", body: MAPPING }));
    await page.route((url) => url.pathname === LINK_PATH, (route) =>
      route.fulfill({ contentType: "text/html", body: RATIO }));
    await page.goto("/days");
    await expect(page).toHaveURL(/\/first-run$/);
    await expectNamedOnce(page);
    await expect(page.getByRole("heading", { level: 1, name: "Your money plan for tomorrow, checked against today." })).toBeVisible();

    await page.getByTestId("first-run-connect-link").click();
    await expect(page.getByTestId("page-name")).toHaveText("Connect your bank");
    await expectNamedOnce(page);

    await page.getByTestId("first-run-token").fill(TOKEN);
    await withHtmxSwap(page, () => page.getByTestId("first-run-connect-submit").click());
    await expect(page.getByRole("heading", { level: 2, name: "Link your accounts" })).toBeVisible();
    await expectNamedOnce(page);

    await withHtmxSwap(page, () => page.getByTestId("simplefin-link-and-sync").click());
    await expect(page.getByRole("heading", { level: 2, name: "Your 50/30/20, from your own numbers" })).toBeVisible();
    await expectNamedOnce(page);
  });

  test("Drop in a CSV, then Check the import", async ({ page }) => {
    await page.goto("/first-run/csv");
    await expect(page.getByRole("heading", { level: 2, name: "Drop in a bank CSV. See your 50/30/20." })).toBeVisible();
    await expectNamedOnce(page);

    const csv = "Date,Description,Amount\n2026-10-01,Payroll,4000\n2026-10-02,Rent,-1500\n";
    await page.getByTestId("first-run-file").setInputFiles({ name: "s.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByTestId("first-run-upload-submit").click();
    await expect(page.getByTestId("first-run-mapping")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Here's how we read the file" })).toBeVisible();
    await expectNamedOnce(page);
  });
});
