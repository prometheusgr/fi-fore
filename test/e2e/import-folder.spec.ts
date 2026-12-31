import fs from "fs";
import os from "os";
import path from "path";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { answerAccount, saveAccountColumns, seedImportAccountRecord, swapStep } from "./helpers/import";

// #2476: a folder of files goes through the single file's steps and check, then one Undo for the folder.

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

// The folder picker is Electron's; outside it the test hands Browse the folder.
async function scanFolder(page: Page, folder: string): Promise<void> {
  await page.goto("/api/import");
  await page.getByTestId("import-more-ways").locator("summary").click();
  await page.evaluate((chosen) => {
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      showOpenDialog: async () => ({ canceled: false, filePaths: [chosen] }),
    };
  }, folder);
  await page.getByTestId("batch-folder-browse").click();
  await expect(page.getByTestId("batch-folder-path")).toHaveValue(folder);
  await withHtmxSwap(page, () => page.locator("#batch-scan-btn").click());
}

// Answers whatever step a file asks, picking the account its name maps to, until the folder's check.
async function walkToFolderCheck(page: Page, accountFor: Record<string, string>): Promise<string[]> {
  const asked: string[] = [];
  for (let guard = 0; guard < 8; guard++) {
    if (await page.getByTestId("import-folder-check").isVisible()) return asked;
    const step = await page.getByTestId("import-steps").getAttribute("data-current-step");
    const filename = (await page.getByTestId("import-file-name").first().textContent())?.trim() ?? "";
    asked.push(`${filename}:${step}`);
    if (step === "accounts") await answerAccount(page, accountFor[filename]);
    else if (step === "columns") await swapStep(page, () => page.locator("#apply-mapping-btn").click());
    else throw new Error(`Unexpected step ${step} for ${filename}`);
  }
  throw new Error("The folder never reached its check");
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`Import a folder of files at ${viewport.width}`, () => {
    test.use({ viewport });

    test("each file takes the steps it needs, the folder's check lists one per file, and one Undo takes them back", async ({ page }) => {
      const tag = `${Date.now()}`;
      const card = await seedImportAccountRecord(page, "Folder Card", "credit");
      const savings = await seedImportAccountRecord(page, "Folder Savings", "cash");
      await saveAccountColumns(page, card.id, "Date,Description,Amount\n2026-01-02,Seed,-1.00\n");
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-2476-e2e-"));
      fs.writeFileSync(path.join(folder, "card.csv"), `Date,Description,Amount\n2026-12-01,Folder grocer ${tag},-20.00\n2026-12-02,Folder fuel ${tag},-30.00\n`);
      fs.writeFileSync(path.join(folder, "unknown-bank.csv"), `Posted,Memo,Debit,Credit\n2026-12-03,Folder cafe ${tag},4.50,\n`);
      try {
        await scanFolder(page, folder);

        const asked = await walkToFolderCheck(page, { "card.csv": card.name, "unknown-bank.csv": savings.name });
        expect(asked[0]).toBe("unknown-bank.csv:accounts");

        const check = page.getByTestId("import-folder-check");
        await expect(check.getByTestId("import-check-heading")).toHaveText("3 new across 2 files");
        await expect(check.getByTestId("import-folder-file")).toHaveCount(2);
        await expect(check.getByTestId("import-folder-file").filter({ hasText: "card.csv" })).toContainText(`for ${card.name}`);
        await expect(check.getByTestId("import-folder-file").filter({ hasText: "unknown-bank.csv" })).toContainText(`for ${savings.name}`);
        if (viewport.width < 768) await expect(page.getByTestId("import-steps-short")).toHaveText("4 of 4 · Rows");
        await expectNoSidewaysScroll(page);

        await withHtmxSwap(page, () => page.getByTestId("import-folder-import").click());
        const notice = page.getByTestId("import-result-notice");
        await expect(notice).toContainText("3 added across 2 accounts");
        await expect(page.getByTestId("import-undo")).toHaveCount(1);
        await expect(page.getByTestId("import-result-note")).toContainText("Moved 2 files to the archive folder");
        expect(fs.readdirSync(path.join(folder, "archive")).sort()).toEqual(["card.csv", "unknown-bank.csv"]);

        await page.getByTestId("import-undo").click();
        await expect(page.getByTestId("import-undone")).toContainText("Removed the 3 transactions");
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
    });

    test("Skip this file leaves it out of the folder's check", async ({ page }) => {
      const tag = `${Date.now()}`;
      const card = await seedImportAccountRecord(page, "Skip Card", "credit");
      await saveAccountColumns(page, card.id, "Date,Description,Amount\n2026-01-02,Seed,-1.00\n");
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-2476-e2e-"));
      fs.writeFileSync(path.join(folder, "a-unknown.csv"), `Posted,Memo,Debit,Credit\n2026-12-03,Skip cafe ${tag},4.50,\n`);
      fs.writeFileSync(path.join(folder, "b-card.csv"), `Date,Description,Amount\n2026-12-01,Skip grocer ${tag},-20.00\n`);
      try {
        await scanFolder(page, folder);
        await expect(page.getByTestId("import-folder-position")).toHaveText("File 1 of 2");

        await withHtmxSwap(page, () => page.getByTestId("import-folder-skip").click());

        const check = page.getByTestId("import-folder-check");
        await expect(check.getByTestId("import-folder-file")).toHaveCount(1);
        await expect(check.getByTestId("import-folder-skipped")).toContainText("a-unknown.csv");
        await expect(check.getByTestId("import-check-heading")).toHaveText("1 new in 1 file");
        await expectNoSidewaysScroll(page);
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
    });
  });
}
