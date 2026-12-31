import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

async function linkAccountToBank(page: Page): Promise<void> {
  const account = await page.request.post("/api/accounts", {
    form: {
      name: `Download Checking ${Date.now()}`,
      account_type: "cash",
      bank_name: "Example Bank",
      bank_url: "https://bank.example.test/login",
    },
  });
  expect(account.ok()).toBe(true);
}

test.describe("Import hub: Download option (#736)", () => {
  test("Open bank browser shows the bank browser directly, and back returns to step 1", async ({
    page,
  }) => {
    await linkAccountToBank(page);
    await page.goto("/api/import");

    await withHtmxSwap(page, () =>
      page.getByTestId("import-way-download").getByRole("link", { name: "Open bank browser" }).click(),
    );

    await expect(page).toHaveURL(/\/api\/import\?option=download/);
    await expect(page.getByTestId("bank-browser")).toBeVisible();
    await expect(page.getByTestId("tab-browser")).toHaveCount(0);

    await withHtmxSwap(page, () => page.getByTestId("import-back").click());
    await expect(page.getByTestId("import-step-file")).toBeVisible();
    await expect(page.getByTestId("import-way-simplefin")).toBeVisible();
    await expect(page.getByTestId("import-way-download")).toBeVisible();
  });

  test("with no bank site saved, the row links to bank setup instead of opening an empty browser", async ({
    page,
  }) => {
    await page.goto("/api/import");

    const card = page.getByTestId("import-way-download");
    await expect(card).toContainText("like PayPal. No site saved yet.");
    await expect(card.getByRole("link", { name: "Open bank browser" })).toHaveCount(0);
    await expect(page.getByTestId("import-download-setup-bank")).toHaveAttribute("href", "/api/bank-setup");
  });

  test("the empty bank browser links to bank setup", async ({ page }) => {
    await page.goto("/api/import?option=download");

    const empty = page.getByTestId("browser-empty-state");
    await expect(empty).toContainText("No Banks Configured");
    await expect(empty.getByRole("link", { name: "Set up a bank" })).toHaveAttribute("href", "/api/bank-setup");
  });
});

test.describe("Import hub: Download option opens an account's bank (#2395)", () => {
  async function accountAtBank(page: Page, bank: string): Promise<number> {
    const response = await page.request.post("/api/accounts", {
      form: { name: `${bank} Account`, account_type: "cash", bank_name: bank, bank_url: `https://${bank.toLowerCase()}.example.test/login` },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).data.accountId;
  }

  test("?account= opens the tab of that account's bank, not the first", async ({ page }) => {
    const stamp = Date.now();
    await accountAtBank(page, `Alpha${stamp}`);
    const second = await accountAtBank(page, `Zulu${stamp}`);

    await page.goto(`/api/import?option=download&account=${second}`);

    const tabs = page.locator(".browser-tab");
    await expect(tabs).toHaveCount(2);
    await expect(page.locator(".browser-tab.active")).toContainText(`Zulu${stamp}`);
    await expect(page.getByTestId("browser-url")).toHaveText(`https://zulu${stamp}.example.test/login`);
  });
});

test.describe("Import window: Download option (#874)", () => {
  test("Open bank browser shows the bank browser inside the Import window", async ({ page }) => {
    await linkAccountToBank(page);
    await page.goto("/api/import?standalone=true");

    await withHtmxSwap(page, () =>
      page.getByTestId("import-way-download").getByRole("link", { name: "Open bank browser" }).click(),
    );

    await expect(page).toHaveURL(/\/api\/import\?standalone=true&option=download/);
    await expect(page.getByTestId("bank-browser")).toBeVisible();
    await expect(page.locator("h1")).toHaveText("Import");
    await expect(page.getByTestId("import-back")).toHaveAttribute("href", "/api/import?standalone=true");
  });

  test("with no bank login URL, Set up a bank asks the main window to open Bank Setup", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { shownPaths: string[] }).shownPaths = [];
      (window as unknown as { electronAPI: object }).electronAPI = {
        showInMainWindow: (path: string) => {
          (window as unknown as { shownPaths: string[] }).shownPaths.push(path);
          return Promise.resolve({ ok: true });
        },
      };
    });
    await page.goto("/api/import?standalone=true");

    await page.getByTestId("import-download-setup-bank").click();

    await expect
      .poll(() => page.evaluate(() => (window as unknown as { shownPaths: string[] }).shownPaths))
      .toEqual(["/api/bank-setup"]);
    await expect(page).toHaveURL(/\/api\/import\?standalone=true$/);
  });
});
