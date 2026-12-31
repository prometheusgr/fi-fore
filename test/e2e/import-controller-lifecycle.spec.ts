import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import { withHtmxSwap } from "./helpers/htmx";
import { answerAccount, chooseImportFile, csvFile, previewFileFor, seedImportAccount, swapStep } from "./helpers/import";

// #307, #2473: one ImportController, idempotent, across the steps htmx swaps into .import-flow.
const unsure = (tag: string) => csvFile(["Date,Description,Amount", `03/04/2025,Cafe ${tag},-4.50`, `05/06/2025,Books ${tag},-12.00`]);

async function swapToImportAgain(page: Page): Promise<void> {
  await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
  await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByTestId("nav-item-import").click());
  await expect(page.getByTestId("import-step-file")).toBeVisible();
}

// A second file of the same layout is known, so it skips the steps the first one asked.
async function toRows(page: Page, accountName: string): Promise<void> {
  await previewFileFor(page, accountName, unsure(`${Date.now()}`), null);
  await expect(page.getByTestId("import-check")).toBeVisible();
}

test.describe("Import Controller Lifecycle (#307, #2473)", () => {
  test("controller initializes on first load", async ({ page }) => {
    await page.goto("/api/import");
    await expect
      .poll(() => page.evaluate(() => typeof (window as unknown as AppWindow).ImportController))
      .toBe("object");
  });

  test("no step carries inline handlers or inline scripts", async ({ page }) => {
    const accountName = await seedImportAccount(page);
    await page.goto("/api/import");
    for (const step of ["file", "accounts", "columns", "rows"]) {
      if (step === "accounts") await chooseImportFile(page, unsure(`${Date.now()}`));
      if (step === "columns") await answerAccount(page, accountName);
      if (step === "rows") await swapStep(page, () => page.locator("#apply-mapping-btn").click());
      await expect(page.getByTestId(`import-step-${step}`)).toBeVisible();
      await expect(page.locator("#import-flow [onclick], #import-flow [onchange], #import-flow [onsubmit]")).toHaveCount(0);
      await expect(page.locator("#import-flow script:not([src])")).toHaveCount(0);
    }
  });

  test("Show chips filter once per click after step swaps and a page swap", async ({ page }) => {
    const accountName = await seedImportAccount(page);
    await page.goto("/api/import");
    await swapToImportAgain(page);
    await swapToImportAgain(page);
    await toRows(page, accountName);

    const needs = page.getByTestId("import-show-needs-category");
    await needs.click();
    await expect(needs).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("import-show-all")).toHaveAttribute("aria-pressed", "false");
    await needs.click();
    await expect(needs).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("import-show-all").click();
    await expect(page.getByTestId("import-rows-new").locator("[data-row-status]:visible")).toHaveCount(2);
  });

  test("A new account… shows its fields once per change after a Back swap", async ({ page }) => {
    const accountName = await seedImportAccount(page);
    await page.goto("/api/import");
    await chooseImportFile(page, unsure(`${Date.now()}`));
    await answerAccount(page, accountName);
    await swapStep(page, () => page.getByTestId("import-step-back").click());

    const select = page.getByTestId("account-select");
    await select.selectOption("new");
    await expect(page.getByTestId("new-account-name")).toBeVisible();
    await expect(page.getByTestId("new-account-name")).toBeFocused();
    const own = await select.locator("option", { hasText: accountName }).getAttribute("value");
    await select.selectOption(own!);
    await expect(page.getByTestId("new-account-name")).toBeHidden();
  });

  test("a step's 4xx shows on the step instead of being dropped", async ({ page }) => {
    await seedImportAccount(page);
    await page.goto("/api/import");
    await chooseImportFile(page, unsure(`${Date.now()}`));
    await page.evaluate(() => {
      const card = document.querySelector('[data-testid="import-step-accounts"]');
      card?.setAttribute("hx-vals", JSON.stringify({ flowSession: "csv-gone", flowAsked: "file,accounts" }));
    });
    await page.getByTestId("import-account-next").click();
    await expect(page.getByTestId("import-flow-error")).toContainText("no longer open");
    await expect(page.getByTestId("import-step-accounts")).toBeVisible();
  });

  test("Cancel and Import another go back to step 1 after HTMX swaps", async ({ page }) => {
    const accountName = await seedImportAccount(page);
    await page.goto("/api/import");
    await swapToImportAgain(page);
    await toRows(page, accountName);
    await withHtmxSwap(page, () => page.getByTestId("import-cancel").click());
    await expect(page.getByTestId("import-step-file")).toBeVisible();

    await toRows(page, accountName);
    await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
    await withHtmxSwap(page, () => page.getByTestId("import-another").click());
    await expect(page.getByTestId("import-step-file")).toBeVisible();
  });

  test("Browse explains the folder picker is desktop-only outside Electron", async ({ page }) => {
    const accountName = await seedImportAccount(page);
    await page.goto("/api/import");
    await toRows(page, accountName);
    await page.goto("/api/import");
    await page.getByTestId("import-more-ways").locator("summary").click();

    let message = "";
    page.once("dialog", async (dialog) => {
      message = dialog.message();
      await dialog.dismiss();
    });
    await page.getByTestId("batch-folder-browse").click();
    await expect.poll(() => message).toContain("desktop app");
  });

  test("Use auto-detected columns resets the editor after HTMX swaps", async ({ page }) => {
    const accountName = await seedImportAccount(page);
    await page.goto("/api/import");
    await swapToImportAgain(page);
    await chooseImportFile(page, unsure(`${Date.now()}`));
    await answerAccount(page, accountName);
    await swapStep(page, () => page.locator("#apply-mapping-btn").click());
    await swapStep(page, () => page.getByTestId("change-mapping").click());

    const role = page.getByTestId("role-select-1");
    await role.selectOption("skip");
    await page.getByTestId("revert-detection").click();
    await expect(role).toHaveValue("description");
  });
});
