import fs from "node:fs";
import path from "node:path";
import { test, expect } from "./fixtures";
import { chooseOther } from "./helpers/needs-review";

/**
 * First run: drop a CSV, see the ratio (#508).
 *
 * The worker database starts from the empty snapshot, so this is the real first
 * five minutes: no onboarding choice, no account, no forecast item. Nothing here
 * resets onboarding — a brand-new install must land on it by itself (#792).
 * Each test shifts the fixture to its own months so the ratio it asserts cannot
 * pick up rows another spec imported into the same worker database.
 */

const FIXTURE = path.join(process.cwd(), "test", "fixtures", "first-run-ratio.csv");
const BAD_FIXTURE = path.join(process.cwd(), "test", "fixtures", "first-run-bad-rows.csv");

/** The fixture, re-dated into `year` so tests stay independent. */
function csvForYear(year: string): Buffer {
  const csv = fs
    .readFileSync(FIXTURE, "utf8")
    .replaceAll("2019-", `${year}-`);
  return Buffer.from(csv, "utf8");
}

async function landOnFirstRun(page: import("@playwright/test").Page): Promise<void> {
  await page.goto("/days");
  await expect(page).toHaveURL(/\/first-run$/);
  await page.getByTestId("first-run-csv-link").click();
  await expect(page).toHaveURL(/\/first-run\/csv$/);
  await expect(page.getByTestId("first-run-upload")).toBeVisible();
}

async function uploadCsv(
  page: import("@playwright/test").Page,
  csv: Buffer,
  accountName: string,
): Promise<void> {
  await page.getByTestId("first-run-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: csv,
  });
  await page.getByTestId("first-run-account-name").fill(accountName);
  await page.getByTestId("first-run-upload-submit").click();
  await expect(page.getByTestId("first-run-mapping")).toBeVisible();
}

test.describe("First run: CSV → 50/30/20 ratio", () => {
  test("a new household lands on the CSV upload, then on its ratio and one next step", async ({
    page,
  }) => {
    await landOnFirstRun(page);

    // Still no account and no forecast anywhere: the upload form is the first ask.
    await uploadCsv(page, csvForYear("2001"), `First Run ${Date.now()}`);

    // The mapping confirmation names what it read before anything is written.
    await expect(page.getByTestId("first-run-columns")).toBeVisible();
    await expect(page.getByTestId("first-run-role-0")).toHaveText("Date");
    await expect(page.getByTestId("first-run-role-2")).toHaveText("Amount");

    await expect(page.locator('link[href="/app.css"]')).toHaveCount(1);

    await page.getByTestId("first-run-import").click();

    await expect(page.getByTestId("first-run-ratio")).toBeVisible();
    await expect(page.locator('link[href="/app.css"]')).toHaveCount(1);
    await expect(page.getByTestId("first-run-ratio-months")).toContainText(
      "3 months in your file",
    );
    await expect(page.getByTestId("first-run-ratio-months")).toContainText("2001");

    // 1,200 Needs / 1,200 Wants / 600 Savings of 3,000 spent, every month.
    await expect(page.getByTestId("first-run-bucket-needs")).toContainText("40.0%");
    await expect(page.getByTestId("first-run-bucket-needs")).toContainText("target 50%");
    await expect(page.getByTestId("first-run-bucket-wants")).toContainText("40.0%");
    await expect(page.getByTestId("first-run-bucket-wants")).toContainText("target 30%");
    await expect(page.getByTestId("first-run-bucket-savings")).toContainText("20.0%");
    await expect(page.getByTestId("first-run-bucket-savings")).toContainText("target 20%");

    // What was imported is stated, not implied.
    await expect(page.getByTestId("first-run-import-summary")).toContainText(
      "Imported 12 transactions",
    );

    // Planning from a charge stays the only primary; syncing is one quiet line away (#795).
    await expect(page.locator('[data-testid="first-run-ratio"] .btn-primary')).toHaveCount(1);
    await expect(page.getByTestId("first-run-sync-hint")).toContainText(
      "Get this every week without files? Connect your bank",
    );

    // The one next step is Needs review for the file's newest month, where a charge becomes a plan item (#2300).
    const nextStep = page.getByTestId("first-run-next-step");
    await expect(nextStep).toBeVisible();
    await expect(nextStep).toHaveText("Plan from your charges");
    await nextStep.click();
    await expect(page).toHaveURL(/\/days\?month=2001-05&tab=review/);
    await expect(page.getByRole("heading", { level: 1, name: "Check-in", exact: true })).toBeVisible();

    await chooseOther(page.getByTestId("txn-row").first(), "Create plan item");
    await expect(page.getByRole("heading", { name: "Create plan item" })).toBeVisible();
  });

  test("a malformed CSV shows an actionable error and writes nothing", async ({ page }) => {
    await landOnFirstRun(page);

    await uploadCsv(page, fs.readFileSync(BAD_FIXTURE), `Bad File ${Date.now()}`);
    await page.getByTestId("first-run-import").click();

    const error = page.getByTestId("first-run-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("nothing was imported");
    await expect(error).toContainText("Row 3");
    await expect(page.getByTestId("first-run-ratio")).toHaveCount(0);

    // Nothing landed: a clean import of the same months reports all twelve rows as new.
    await page.goto("/first-run/csv");
    await uploadCsv(page, csvForYear("2019"), `Clean File ${Date.now()}`);
    await page.getByTestId("first-run-import").click();
    await expect(page.getByTestId("first-run-import-summary")).toContainText(
      "Imported 12 transactions",
    );
    await expect(page.getByTestId("first-run-import-summary")).not.toContainText(
      "already here",
    );
  });

  test("dropping the same file in again creates no duplicates", async ({ page }) => {
    await landOnFirstRun(page);
    const accountName = `Repeat Run ${Date.now()}`;

    await uploadCsv(page, csvForYear("2002"), accountName);
    await page.getByTestId("first-run-import").click();
    await expect(page.getByTestId("first-run-import-summary")).toContainText(
      "Imported 12 transactions",
    );

    await page.goto("/first-run/csv");
    await uploadCsv(page, csvForYear("2002"), accountName);
    await page.getByTestId("first-run-import").click();

    await expect(page.getByTestId("first-run-ratio")).toBeVisible();
    await expect(page.getByTestId("first-run-import-summary")).toContainText(
      "12 already here, skipped",
    );
    // The ratio is unchanged by a duplicate import, not doubled.
    await expect(page.getByTestId("first-run-bucket-needs")).toContainText("40.0%");
  });
});
