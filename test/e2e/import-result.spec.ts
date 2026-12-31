import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { buildNavigateScript } from "../../src/electron/showInMainWindow";
import { withHtmxSwap } from "./helpers/htmx";

import { csvFile, importFileFor, previewFileFor, seedImportAccount } from "./helpers/import";

// Unique descriptions per run so the shared worker DB never sees these rows as duplicates.
function uniqueCsv() {
  const stamp = `${Date.now()}-${Math.random()}`;
  return csvFile([
    "Date,Description,Category,Amount",
    `2025-10-13,"Coffee ${stamp}","Restaurants",-4.5`,
    `2025-10-12,"Clay ${stamp}","Pottery ${stamp}",-62.1`,
    `2025-10-11,"Bonus ${stamp}","Bonus ${stamp}",1500`,
  ]);
}

function seedAccount(page: Page): Promise<string> {
  return seedImportAccount(page, "Result Checking", "cash");
}

test.describe("Import result (#255, #2473)", () => {
  let accountName: string;

  test.beforeEach(async ({ page }) => {
    accountName = await seedAccount(page);
    await previewFileFor(page, accountName, uniqueCsv());
  });

  test("a successful import replaces Rows with one notice on the Transactions row", async ({ page }) => {
    await withHtmxSwap(page, () => page.getByTestId("import-btn").click());

    const notice = page.getByTestId("import-result-notice");
    await expect(notice).toContainText(`3 added to ${accountName}`);
    await expect(page.locator(".import-preview")).toHaveCount(0);
    await expect(page.getByTestId("import-steps")).toHaveCount(0);
  });

  test("Import another returns to step 1 with no file chosen", async ({ page }) => {
    await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
    await withHtmxSwap(page, () => page.getByTestId("import-another").click());

    await expect(page.getByTestId("import-result")).toHaveCount(0);
    await expect(page.getByTestId("import-steps")).toHaveAttribute("data-current-step", "file");
    await expect(page.getByTestId("csv-file-input")).toHaveValue("");
  });

  test("a failed import keeps Rows so the user can retry", async ({ page }) => {
    await page.route("**/api/bank-import/import", (route) =>
      route.continue({ postData: (route.request().postData() || "").replace(/sessionId=[^&]*/, "sessionId=expired") }),
    );
    await withHtmxSwap(page, () => page.getByTestId("import-btn").click());

    await expect(page.getByTestId("import-error")).toContainText("This file is no longer open. Choose it again.");
    await expect(page.locator(".import-preview")).toBeVisible();
    await expect(page.getByTestId("import-btn")).toBeVisible();
    await expect(page.getByTestId("import-result")).toHaveCount(0);

    await withHtmxSwap(page, () => page.getByTestId("import-start-over").click());
    await expect(page.getByTestId("import-steps")).toHaveAttribute("data-current-step", "file");
  });
});

test.describe("Way back into the app after import (#282)", () => {
  test.beforeEach(async ({ page }) => {
    await importFileFor(page, await seedAccount(page), uniqueCsv());
  });

  test("main navigation stays visible next to the result", async ({ page }) => {
    await expect(page.locator(".nav-bar")).toBeVisible();
  });

  test("Needs review opens Days' Needs review", async ({ page }) => {
    await page.getByTestId("import-needs-review").click();
    await expect(page).toHaveURL(/\/days\?tab=review$/);
    await expect(page.getByTestId("import-result")).toHaveCount(0);
  });

  test("the result links to the imported days in Transactions", async ({ page }) => {
    await page.getByTestId("import-result-transactions").click();
    await expect(page).toHaveURL(/\/api\/transactions\?dateFrom=2025-10-11&dateTo=2025-10-13/);
  });
});

test.describe("Import window result links (#509)", () => {
  test.beforeEach(async ({ page }) => {
    await seedAccount(page);
    const accountName = await seedAccount(page);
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
    await importFileFor(page, accountName, uniqueCsv(), "/api/import?standalone=true");
  });

  test("result links hand off to the main window instead of loading pages here", async ({ page }) => {
    for (const testId of ["import-needs-review", "import-result-transactions"]) {
      await expect(page.getByTestId(testId)).not.toHaveAttribute("hx-get", /.*/);
    }

    await page.getByTestId("import-needs-review").click();
    await page.getByTestId("import-result-transactions").click();

    const calls = await page.evaluate(
      () => (window as unknown as { __mainWindowCalls: string[] }).__mainWindowCalls,
    );
    expect(calls).toEqual(["/days?tab=review", "/api/transactions?dateFrom=2025-10-11&dateTo=2025-10-13"]);
    await expect(page.getByTestId("import-result")).toBeVisible();
  });

  test("Import another still works", async ({ page }) => {
    await withHtmxSwap(page, () => page.getByTestId("import-another").click());
    await expect(page.getByTestId("import-result")).toHaveCount(0);
    await expect(page.getByTestId("import-steps")).toHaveAttribute("data-current-step", "file");
  });

  test("a refused hand-off says so and leaves the result on screen (#530)", async ({ page }) => {
    await page.evaluate(() => {
      (window as unknown as { electronAPI: { showInMainWindow: () => Promise<unknown> } }).electronAPI.showInMainWindow =
        () => Promise.resolve({ ok: false });
    });
    const error = page.getByTestId("import-handoff-error");
    await expect(error).toBeHidden();
    await page.getByTestId("import-result-transactions").click();
    await expect(error).toBeVisible();
    await expect(page.getByTestId("import-result")).toBeVisible();
  });

  test("a failed hand-off call says so too (#530)", async ({ page }) => {
    await page.evaluate(() => {
      (window as unknown as { electronAPI: { showInMainWindow: () => Promise<unknown> } }).electronAPI.showInMainWindow =
        () => Promise.reject(new Error("ipc down"));
    });
    await page.getByTestId("import-needs-review").click();
    await expect(page.getByTestId("import-handoff-error")).toBeVisible();
  });

  test("the hand-off script loads the page into #main and pushes the URL (#530)", async ({ page }) => {
    await page.addInitScript(() => {
      delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    });
    await page.goto("/days");
    const before = await page.locator("#main").innerHTML();
    await page.evaluate(buildNavigateScript("/api/transactions"));
    await expect(page).toHaveURL(/\/api\/transactions$/);
    await expect.poll(() => page.locator("#main").innerHTML()).not.toBe(before);
    await page.goBack();
    await expect(page).toHaveURL(/\/days$/);
  });

  test("the hand-off script reports not-ready when the main window has no #main (#530)", async ({ page }) => {
    await page.setContent("<html><body>loading</body></html>");
    expect(await page.evaluate(buildNavigateScript("/days"))).toBe(false);
  });
});

test.describe("Import window result links without the desktop bridge (#530)", () => {
  test("the links still navigate", async ({ page }) => {
    await seedAccount(page);
    const accountName = await seedAccount(page);
    await page.addInitScript(() => {
      delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    });
    await importFileFor(page, accountName, uniqueCsv(), "/api/import?standalone=true");
    await page.getByTestId("import-needs-review").click();
    await expect(page).toHaveURL(/\/days\?tab=review$/);
  });
});
