import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { backupBridgeCalls, stubBackupBridge } from "./helpers/backup-bridge";

// #1373: an optional passphrase on Backup, asked for again on Restore.

const PASSPHRASE = "correct horse battery staple";

test.describe("Backup & Restore passphrase (#1373)", () => {
  let dir: string;

  test.beforeEach(async ({ page }) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-backup-passphrase-"));
    await seedOnboardedHousehold(page);
  });

  test.afterEach(async ({ workerDbPath }) => {
    fs.rmSync(`${workerDbPath}.pending-restore`, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("backs up with a passphrase, then restores only with that passphrase", async ({ page, workerDbPath }) => {
    const backupFile = path.join(dir, "household.sqlite.enc");
    await stubBackupBridge(page, backupFile);
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto("/api/backup");
    const status = page.getByTestId("backup-status");

    await expect(page.getByTestId("backup-passphrase-warning")).toContainText("can't reset it or recover it");
    await page.getByLabel("Passphrase", { exact: true }).fill(PASSPHRASE);
    await page.getByLabel("Confirm passphrase").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Save Backup…" }).click();
    await expect(status).toContainText("Encrypted backup saved: household.sqlite.enc");
    await expect(page.getByLabel("Passphrase", { exact: true })).toHaveValue("");
    expect(fs.readFileSync(backupFile).subarray(0, 8).toString("latin1")).toBe("FIFOREBK");

    await page.getByRole("button", { name: "Choose Backup to Restore…" }).click();
    await expect(status).toContainText("This backup is encrypted");
    const restorePassphrase = page.getByLabel("Backup passphrase");
    await expect(restorePassphrase).toBeFocused();

    await restorePassphrase.fill("not the passphrase");
    await page.getByRole("button", { name: "Restore Encrypted Backup" }).click();
    await expect(status).toContainText("Wrong passphrase or damaged file.");
    await expect(status).toHaveClass(/\balert-error\b/);
    expect(fs.existsSync(`${workerDbPath}.pending-restore`)).toBe(false);

    await restorePassphrase.fill(PASSPHRASE);
    await restorePassphrase.press("Enter");
    await expect(status).toContainText("Restore staged from: household.sqlite.enc");
    await expect(restorePassphrase).toBeHidden();
    expect(fs.existsSync(`${workerDbPath}.pending-restore`)).toBe(true);
    await expect.poll(async () => (await backupBridgeCalls(page)).restarts).toBe(1);
  });

  test("a confirm passphrase that doesn't match blocks the backup before any save dialog", async ({ page }) => {
    await stubBackupBridge(page, path.join(dir, "never.sqlite.enc"));
    await page.goto("/api/backup");

    await page.getByLabel("Passphrase", { exact: true }).fill(PASSPHRASE);
    await page.getByLabel("Confirm passphrase").fill(`${PASSPHRASE}!`);
    await page.getByRole("button", { name: "Save Backup…" }).click();

    await expect(page.getByTestId("backup-status")).toContainText("The passphrases don't match.");
    await expect(page.getByLabel("Confirm passphrase")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Confirm passphrase")).toBeFocused();
    expect((await backupBridgeCalls(page)).save).toBe(0);
  });

  test("a blank passphrase saves a plain backup, as before", async ({ page }) => {
    const backupFile = path.join(dir, "plain.sqlite");
    await stubBackupBridge(page, backupFile);
    await page.goto("/api/backup");

    await page.getByRole("button", { name: "Save Backup…" }).click();

    await expect(page.getByTestId("backup-status")).toContainText("Backup saved: plain.sqlite");
    expect(fs.readFileSync(backupFile).subarray(0, 15).toString()).toBe("SQLite format 3");
  });
});
