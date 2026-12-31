import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { withHtmxRequest, withHtmxSwap } from "./htmx";

export interface ImportFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** A CSV file to choose on step 1. */
export function csvFile(lines: string[], name = "bank.csv"): ImportFile {
  return { name, mimeType: "text/csv", buffer: Buffer.from(lines.join("\n") + "\n") };
}

/** Skips onboarding and adds an account with a name no other test uses. */
export async function seedImportAccountRecord(page: Page, prefix = "Import Card", type = "credit"): Promise<{ id: number; name: string }> {
  await page.request.get("/onboarding/skip", { maxRedirects: 0 });
  const name = `${prefix} ${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const res = await page.request.post("/api/accounts", { form: { name, account_type: type } });
  expect(res.ok()).toBe(true);
  return { id: (await res.json()).data.accountId, name };
}

export async function seedImportAccount(page: Page, prefix = "Import Card", type = "credit"): Promise<string> {
  return (await seedImportAccountRecord(page, prefix, type)).name;
}

/** Step 2: picks one of your accounts by name, then Next. */
export async function answerAccount(page: Page, accountName: string): Promise<void> {
  const select = page.getByTestId("account-select");
  const value = await select.locator("option", { hasText: accountName }).getAttribute("value");
  await select.selectOption(value!);
  await withHtmxSwap(page, () => page.getByTestId("import-account-next").click());
}

/** Step 1: choosing a file sends it; waits for that request's answer, then for its swap to settle. */
export async function chooseImportFile(page: Page, file: ImportFile | string): Promise<void> {
  // htmx binds the form's change trigger only once it has processed the swapped-in step.
  await page.waitForFunction(() => {
    const form = document.getElementById("bank-import-form") as (HTMLElement & { "htmx-internal-data"?: { initHash?: unknown } }) | null;
    return !!form?.["htmx-internal-data"]?.initHash;
  });
  const action = await page.locator("#bank-import-form").getAttribute("hx-post");
  await withHtmxRequest(page, action!, () => page.getByTestId("csv-file-input").setInputFiles(file));
  await expect(page.locator(".htmx-settling")).toHaveCount(0);
}

/** Clicks a control whose request swaps the next step in. */
export async function swapStep(page: Page, click: () => Promise<void>): Promise<void> {
  await withHtmxSwap(page, click);
}

/** Gives an account saved columns: a confident file chosen for it keeps its layout (#2473). */
export async function saveAccountColumns(page: Page, accountId: number, csv = "Date,Description,Amount\n2026-01-02,Seed,-1.00\n"): Promise<void> {
  const detect = await page.request.post("/api/bank-import/detect-mapping", {
    multipart: {
      accountId: String(accountId),
      file: { name: "seed.csv", mimeType: "text/csv", buffer: Buffer.from(csv) },
    },
  });
  expect(detect.ok(), await detect.text()).toBe(true);
}

/** Takes a file through whichever steps fi-fore asks for, stopping on Rows; a null start stays on the open step 1. */
export async function previewFileFor(page: Page, accountName: string, file: ImportFile, startUrl: string | null = "/api/import"): Promise<void> {
  if (startUrl) await page.goto(startUrl);
  await chooseImportFile(page, file);
  const steps = page.getByTestId("import-steps");
  if ((await steps.getAttribute("data-current-step")) === "accounts") await answerAccount(page, accountName);
  if ((await steps.getAttribute("data-current-step")) === "columns") await swapStep(page, () => page.locator("#apply-mapping-btn").click());
  await expect(steps).toHaveAttribute("data-current-step", "rows");
}

/** Imports a file into an account and waits for the notice on the Transactions row. */
export async function importFileFor(page: Page, accountName: string, file: ImportFile, startUrl: string | null = "/api/import"): Promise<void> {
  await previewFileFor(page, accountName, file, startUrl);
  await swapStep(page, () => page.getByTestId("import-btn").click());
  await expect(page.getByTestId("import-result-notice")).toBeVisible();
}
