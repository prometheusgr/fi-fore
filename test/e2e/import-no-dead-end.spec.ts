import fs from "fs";
import os from "os";
import path from "path";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseImportFile, saveAccountColumns, seedImportAccountRecord } from "./helpers/import";

function seedAccount(page: Page, label: string): Promise<{ id: number; name: string }> {
  return seedImportAccountRecord(page, label, "cash");
}

test.describe("No dead end after an import (#338)", () => {
  test("a folder import ends on the same notice as a file: another import, Needs review and the transactions (#2476)", async ({ page }) => {
    const account = await seedAccount(page, "Folder End");
    await saveAccountColumns(page, account.id);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-338-"));
    fs.writeFileSync(
      path.join(folder, "end.csv"),
      `Date,Description,Amount\n2026-02-03,Folder end ${Date.now()},-5.00\n`,
    );
    try {
      await page.goto("/api/import");
      await page.getByTestId("import-more-ways").locator("summary").click();
      await page.evaluate((value) => {
        (document.getElementById("batch-folder-path") as HTMLInputElement).value = value;
      }, folder);
      await withHtmxSwap(page, () => page.locator("#batch-scan-btn").click());
      await withHtmxSwap(page, () => page.getByTestId("import-folder-import").click());

      const result = page.getByTestId("import-result");
      await expect(result.getByTestId("import-needs-review")).toBeVisible();
      await expect(result.getByTestId("import-result-transactions")).toBeVisible();

      await withHtmxSwap(page, () => result.getByTestId("import-another").click());
      await expect(page.getByTestId("import-step-file")).toBeVisible();
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  test("a nothing-new preview ends with a way on after Done", async ({ page }) => {
    const account = await seedAccount(page, "Nothing New");
    await seedAccount(page, "Other");
    await saveAccountColumns(page, account.id);
    const csv = Buffer.from(`Date,Description,Amount\n2026-03-04,Nothing new ${Date.now()},-9.00\n`);

    async function previewSameFile(): Promise<void> {
      await page.goto(`/api/import?select=${account.id}`);
      await chooseImportFile(page, { name: "same.csv", mimeType: "text/csv", buffer: csv });
    }

    await previewSameFile();
    await withHtmxSwap(page, () => page.getByTestId("import-btn").click());
    await expect(page.getByTestId("import-result")).toBeVisible();

    await previewSameFile();
    await expect(page.getByTestId("import-nothing-new")).toBeVisible();
    await withHtmxSwap(page, () => page.getByTestId("import-done-btn").click());
    await expect(page.getByTestId("import-checked")).toContainText("Nothing new");
    await expect(page.getByTestId("import-result-checkin")).toBeVisible();
    await expect(page.getByTestId("import-result-transactions")).toBeVisible();

    await withHtmxSwap(page, () => page.getByTestId("import-another").click());
    await expect(page.getByTestId("import-step-file")).toBeVisible();
  });

  test("a previewed import can be cancelled", async ({ page }) => {
    const account = await seedAccount(page, "Cancel");
    await seedAccount(page, "Other");
    await saveAccountColumns(page, account.id);
    await page.goto(`/api/import?select=${account.id}`);
    await chooseImportFile(page, { name: "c.csv", mimeType: "text/csv", buffer: Buffer.from(`Date,Description,Amount\n2026-04-05,Cancel ${Date.now()},-2.00\n`) });
    await expect(page.getByTestId("import-btn")).toBeVisible();

    await withHtmxSwap(page, () => page.getByTestId("import-cancel").click());
    await expect(page.getByTestId("import-step-file")).toBeVisible();
  });
});
