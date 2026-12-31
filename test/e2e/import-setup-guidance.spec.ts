import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

async function createBank(page: Page, name: string, url: string): Promise<void> {
  const res = await page.request.post("/api/banks", { form: { name, url } });
  expect(res.ok()).toBe(true);
}

async function createLinkedAccount(page: Page, name: string, bank: string, url: string): Promise<void> {
  const res = await page.request.post("/api/accounts", {
    form: { name, account_type: "cash", bank_name: bank, bank_url: url },
  });
  expect(res.ok()).toBe(true);
}

interface StubWindow {
  shownPaths: string[];
  emitDownload: (filePath: string, filename: string) => void;
}

async function stubDesktopBridge(page: Page, handOffOk = true): Promise<void> {
  await page.addInitScript((ok) => {
    const scope = window as unknown as StubWindow & { electronAPI: object };
    scope.shownPaths = [];
    scope.electronAPI = {
      showInMainWindow: (path: string) => {
        scope.shownPaths.push(path);
        return Promise.resolve({ ok });
      },
      onBankDownload: (callback: (filePath: string, filename: string) => void) => {
        scope.emitDownload = callback;
      },
      removeBankDownloadListener: () => undefined,
      discardBankDownload: () => undefined,
    };
  }, handOffOk);
}

test.describe("Download card names the missing step (#978)", () => {
  test("no bank, then a bank without an account, then ready", async ({ page }) => {
    await page.goto("/api/import");
    const card = page.getByTestId("import-way-download");
    await expect(card).toContainText("No site saved yet.");
    await expect(card.getByTestId("setup-status")).toContainText("Bank added ✗");
    await expect(card.getByRole("link")).toHaveCount(1);

    await createBank(page, "PayPal", "https://www.paypal.com/signin");
    await page.goto("/api/import");
    await expect(card).toContainText("PayPal has a login URL but no account.");
    await expect(card.getByTestId("setup-status")).toContainText("Bank added ✓ · Account linked ✗");
    await expect(card.getByRole("link", { name: "Link an account" })).toHaveAttribute("href", "/api/bank-setup");

    await createLinkedAccount(page, "PayPal Balance", "PayPal", "https://www.paypal.com/signin");
    await page.goto("/api/import");
    await expect(card).toContainText("Ready: PayPal");
    await expect(card.getByTestId("setup-status")).toHaveCount(0);
    await expect(card.getByRole("link", { name: "Open bank browser" })).toBeVisible();
  });

  test("the empty bank browser shows the same status line above its empty state", async ({ page }) => {
    await createBank(page, "PayPal", "https://www.paypal.com/signin");
    await page.goto("/api/import?option=download");

    await expect(page.getByTestId("setup-status")).toContainText("Account linked ✗");
    await expect(page.getByTestId("browser-empty-state")).toBeVisible();
  });
});

test.describe("Bank Setup: Create account (#978)", () => {
  test("a bank with a URL and no account creates one, then opens the bank browser on its tab", async ({ page }) => {
    await createBank(page, "PayPal", "https://www.paypal.com/signin");
    await createBank(page, "No URL Bank", "");
    await page.goto("/api/bank-setup");

    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(1);
    await withHtmxSwap(page, () => page.getByRole("button", { name: "Create account" }).click());

    const created = page.getByTestId("account-created");
    await expect(created).toContainText("Created account PayPal");
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);

    await withHtmxSwap(page, () => created.getByRole("link", { name: "Open in bank browser →" }).click());
    await expect(page).toHaveURL(/\/api\/import\?option=download&bank=\d+/);
    await expect(page.getByTestId("bank-browser")).toBeVisible();
    await expect(page.locator(".browser-tab.active")).toHaveText("PayPal · PayPal");
  });
});

test.describe("Bank browser guidance (#978)", () => {
  test("shows the three steps with the first current, and labels the tab with its account", async ({ page }) => {
    await createLinkedAccount(page, "PayPal Balance", "PayPal", "https://www.paypal.com/signin");
    await page.goto("/api/import?option=download");

    const steps = page.getByTestId("browser-steps");
    await expect(steps.locator("li")).toHaveText(["1 Log in", "2 Download your statement as CSV", "3 Confirm columns"]);
    await expect(steps.locator('[aria-current="step"]')).toContainText("Log in");
    await expect(page.locator(".browser-tab.active")).toHaveText("PayPal · PayPal Balance");
  });

  test("a one-account bank imports a download without asking which account", async ({ page }) => {
    await stubDesktopBridge(page);
    await createLinkedAccount(page, "PayPal Balance", "PayPal", "https://www.paypal.com/signin");
    const processed = page.waitForRequest("**/api/bank-import/process-download");
    await page.route("**/api/bank-import/process-download", (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>mapped</p>" }),
    );
    await page.goto("/api/import?option=download");

    await page.evaluate(() => (window as unknown as StubWindow).emitDownload("/tmp/a.csv", "a.csv"));

    expect((await processed).postDataJSON()).toMatchObject({ accountName: "PayPal Balance" });
    await expect(page.getByTestId("account-selector")).toHaveCount(0);
  });

  test("a two-account bank asks which account the download is for", async ({ page }) => {
    await stubDesktopBridge(page);
    await createLinkedAccount(page, "Chase Checking", "Chase", "https://www.chase.com");
    await createLinkedAccount(page, "Chase Credit", "Chase", "https://www.chase.com");
    await page.goto("/api/import?option=download");
    await expect(page.locator(".browser-tab.active")).toHaveText("Chase · 2 accounts");

    await page.evaluate(() => (window as unknown as StubWindow).emitDownload("/tmp/a.csv", "a.csv"));

    await expect(page.getByTestId("account-selector")).toBeVisible();
    await expect(page.getByTestId("browser-steps").locator('[aria-current="step"]')).toContainText("Confirm columns");
  });
});

test.describe("Import window hand-off (#978)", () => {
  test("the empty bank browser's Set up a bank asks the main window to open Bank Setup", async ({ page }) => {
    await stubDesktopBridge(page);
    await page.goto("/api/import?standalone=true&option=download");

    await page.getByTestId("empty-state-action").click();

    await expect
      .poll(() => page.evaluate(() => (window as unknown as StubWindow).shownPaths))
      .toEqual(["/api/bank-setup"]);
    await expect(page).toHaveURL(/option=download/);
  });

  for (const [name, url, trigger] of [
    ["the hub", "/api/import?standalone=true", "import-download-setup-bank"],
    ["the Download option", "/api/import?standalone=true&option=download", "empty-state-action"],
  ]) {
    test(`a failed hand-off shows the error alert on ${name}`, async ({ page }) => {
      await stubDesktopBridge(page, false);
      await page.goto(url);
      const alert = page.getByTestId("import-handoff-error");
      await expect(alert).toBeHidden();

      await page.getByTestId(trigger).click();

      await expect(alert).toBeVisible();
      await expect(alert).toContainText("Couldn't open that in the main window");
    });
  }
});
