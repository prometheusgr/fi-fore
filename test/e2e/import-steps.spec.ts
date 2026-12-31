import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { answerAccount, chooseImportFile, csvFile, seedImportAccount, swapStep } from "./helpers/import";

// #2473: a file takes four short steps, File → Accounts → Columns → Rows, and ends on the Transactions row.
const stamp = () => `${Date.now()}`;

// Day and month both fit under 13, so detection is unsure and asks on Columns.
function unsureFile(tag: string) {
  return csvFile(["Date,Description,Amount", `03/04/2025,Corner Cafe ${tag},-4.50`, `05/06/2025,Book Shop ${tag},-12.00`], "rewards.csv");
}

function laterFile(tag: string) {
  return csvFile(["Date,Description,Amount", `05/06/2025,Book Shop ${tag},-12.00`, `07/08/2025,Fuel Stop ${tag},-30.00`], "rewards-july.csv");
}

async function stepOf(page: Page): Promise<string | null> {
  return page.getByTestId("import-steps").getAttribute("data-current-step");
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function newFileThroughEverySteps(page: Page, accountName: string, tag: string): Promise<void> {
  await page.goto("/api/import");
  await expect(page.getByTestId("import-step-file")).toBeVisible();
  expect(await stepOf(page)).toBe("file");

  await chooseImportFile(page, unsureFile(tag));
  expect(await stepOf(page)).toBe("accounts");
  await expect(page.getByTestId("import-file-name")).toHaveText("rewards.csv");

  await answerAccount(page, accountName);
  expect(await stepOf(page)).toBe("columns");
  await expect(page.locator('[data-step="accounts"].is-done')).toHaveCount(1);

  await swapStep(page, () => page.locator("#apply-mapping-btn").click());
  expect(await stepOf(page)).toBe("rows");
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`Import steps at ${viewport.width}`, () => {
    test.use({ viewport });

    test("a new file goes File → Accounts → Columns → Rows, imports, and undoes", async ({ page }) => {
      const accountName = await seedImportAccount(page, "Rewards Card");
      const tag = stamp();
      await newFileThroughEverySteps(page, accountName, tag);

      await expect(page.getByTestId("import-check-heading")).toContainText(`2 new for ${accountName}`);
      await expect(page.getByTestId("import-rows-new").locator("[data-row-status]")).toHaveCount(2);
      await expect(page.getByTestId("import-rows-new")).toContainText(accountName);
      await expect(page.getByTestId("import-show-needs-category")).toContainText("2");
      if (viewport.width < 768) {
        await expect(page.getByTestId("import-steps-short")).toHaveText("4 of 4 · Rows");
      }
      await expectNoSidewaysScroll(page);

      await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
      const notice = page.getByTestId("import-result-notice");
      await expect(notice).toContainText(`2 added to ${accountName}`);
      await expect(notice).toContainText("2 need a category");
      await expect(notice.getByTestId("import-needs-review")).toBeVisible();
      await expect(page.getByTestId("import-undo")).toBeFocused();

      await page.getByTestId("import-undo").click();
      await expect(page.getByTestId("import-undone")).toContainText("Removed the 2 transactions");
    });

    test("a file fi-fore knows goes straight from File to Rows", async ({ page }) => {
      const accountName = await seedImportAccount(page, "Rewards Card");
      const tag = stamp();
      await newFileThroughEverySteps(page, accountName, tag);
      await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
      await expect(page.getByTestId("import-result-notice")).toBeVisible();

      await page.goto("/api/import");
      await chooseImportFile(page, laterFile(tag));
      expect(await stepOf(page)).toBe("rows");
      await expect(page.locator(".import-steps-item.is-done")).toHaveCount(3);
      await expect(page.getByTestId("mapping-summary")).toContainText(`saved for ${accountName}`);
      await expect(page.getByTestId("import-rows-duplicate")).toContainText(`Already here as Book Shop ${tag}`);
      await expectNoSidewaysScroll(page);

      await page.getByTestId("import-show-duplicate").click();
      await expect(page.getByTestId("import-rows-new")).toBeHidden();
      await expect(page.getByTestId("import-rows-duplicate")).toBeVisible();
      await page.getByTestId("import-show-all").click();
      await expect(page.getByTestId("import-rows-new")).toBeVisible();
    });
  });
}

test("an already-here row can still be imported as a second charge (#2487)", async ({ page }) => {
  const accountName = await seedImportAccount(page, "Rewards Card");
  const tag = stamp();
  await newFileThroughEverySteps(page, accountName, tag);
  await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
  await expect(page.getByTestId("import-result-notice")).toBeVisible();

  await page.goto("/api/import");
  await chooseImportFile(page, laterFile(tag));
  await expect(page.getByTestId("import-btn")).toHaveText("Import 1");
  await page.getByTestId("import-anyway").check();
  await expect(page.getByTestId("import-btn")).toHaveText("Import 2");
  await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
  await expect(page.getByTestId("import-result-notice")).toContainText("2 added");
});

test("with only already-here rows, marking one shows the Import button (#2487)", async ({ page }) => {
  const accountName = await seedImportAccount(page, "Rewards Card");
  const tag = stamp();
  await newFileThroughEverySteps(page, accountName, tag);
  await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
  await expect(page.getByTestId("import-result-notice")).toBeVisible();

  await page.goto("/api/import");
  await chooseImportFile(page, csvFile(["Date,Description,Amount", `05/06/2025,Book Shop ${tag},-12.00`], "again.csv"));
  await expect(page.getByTestId("import-btn")).toBeHidden();
  await expect(page.getByTestId("import-done-btn")).toBeVisible();
  await page.getByTestId("import-anyway").check();
  await expect(page.getByTestId("import-btn")).toHaveText("Import 1");
});

test("Back keeps the file and the account chosen", async ({ page }) => {
  const accountName = await seedImportAccount(page, "Rewards Card");
  await page.goto("/api/import");
  await chooseImportFile(page, unsureFile(stamp()));
  await answerAccount(page, accountName);
  expect(await stepOf(page)).toBe("columns");

  await swapStep(page, () => page.getByTestId("import-step-back").click());
  expect(await stepOf(page)).toBe("accounts");
  await expect(page.getByTestId("account-select").locator("option:checked")).toContainText(accountName);
  await expect(page.getByTestId("import-file-name")).toHaveText("rewards.csv");

  await swapStep(page, () => page.getByTestId("import-step-back").click());
  expect(await stepOf(page)).toBe("file");
  await expect(page.getByTestId("import-file-name")).toHaveText("rewards.csv");
  await swapStep(page, () => page.getByTestId("import-file-next").click());
  expect(await stepOf(page)).toBe("columns");
});

test("Change on Rows opens Columns, where the kept layout can be forgotten", async ({ page }) => {
  const accountName = await seedImportAccount(page, "Rewards Card");
  const tag = stamp();
  await newFileThroughEverySteps(page, accountName, tag);

  await swapStep(page, () => page.getByTestId("change-mapping").click());
  expect(await stepOf(page)).toBe("columns");
  await swapStep(page, () => page.getByTestId("forget-mapping").click());
  expect(await stepOf(page)).toBe("columns");
  await expect(page.getByTestId("forget-mapping")).toHaveCount(0);
});

test("Change on a recognized file's account line reopens Accounts, and another account takes the rows", async ({ page }) => {
  const accountName = await seedImportAccount(page, "Rewards Card");
  const otherName = await seedImportAccount(page, "Second Card");
  const tag = stamp();
  await newFileThroughEverySteps(page, accountName, tag);
  await withHtmxSwap(page, () => page.getByTestId("import-btn").click());

  await page.goto("/api/import");
  await chooseImportFile(page, laterFile(tag));
  expect(await stepOf(page)).toBe("rows");
  await swapStep(page, () => page.getByTestId("change-account").click());
  expect(await stepOf(page)).toBe("accounts");
  await expect(page.getByTestId("account-select").locator("option:checked")).toContainText(accountName);

  await answerAccount(page, otherName);
  if ((await stepOf(page)) === "columns") await swapStep(page, () => page.locator("#apply-mapping-btn").click());
  await expect(page.getByTestId("import-check-heading")).toContainText(otherName);
});
