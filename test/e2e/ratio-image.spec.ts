import fs from "node:fs";
import type { Page, Request } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #1898: Ratio › Save as image previews the household's own shares, then saves or copies a bare PNG, asking no host.

const RENT = "E2E-1898-Rent";
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

async function seed(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createCategory(page, RENT);
  const account = await page.request.post("/api/accounts", { data: { name: "Ratio Image Checking", account_type: "cash" } });
  expect(account.ok()).toBe(true);
  await createTransaction(page, { date: `${month}-01`, account: "Ratio Image Checking", description: "Pay", amount: 3000, category: "Income" });
  await createTransaction(page, { date: `${month}-02`, account: "Ratio Image Checking", description: "Rent", amount: -1200, category: RENT });
  await createForecast(page, { category: RENT, amount: -1500, frequency: "monthly", account_type: "cash" });
}

function chunkTypes(bytes: Buffer): string[] {
  const types: string[] = [];
  for (let at = 8; at < bytes.length; ) {
    types.push(bytes.toString("latin1", at + 4, at + 8));
    at += 12 + bytes.readUInt32BE(at);
  }
  return types;
}

function recordHostRequests(page: Page): Request[] {
  const requests: Request[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request);
  });
  return requests;
}

// Home's cards load lazily, so recording starts once the page is quiet: everything after is the image's own doing.
async function openPreview(page: Page) {
  await page.goto("/");
  const toggle = page.getByTestId("home-ratio").getByTestId("ratio-menu-toggle");
  await expect(toggle).toBeVisible();
  await page.waitForLoadState("networkidle");
  const requests = recordHostRequests(page);
  await toggle.focus();
  await page.keyboard.press("Enter");
  const item = page.getByTestId("home-ratio").getByRole("menuitem", { name: "Save as image" });
  await item.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Save as image" });
  await expect(dialog).toBeVisible();
  const preview = dialog.getByTestId("ratio-image-preview");
  await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(1200);
  return { toggle, dialog, preview, requests };
}

test.describe("Ratio › Save as image", () => {
  test.beforeEach(async ({ page }) => {
    await seed(page);
  });

  test("previews what the image holds, then saves a 1200×630 PNG with only pixel chunks, asking no host", async ({ page }) => {
    const { dialog, preview, requests } = await openPreview(page);
    await expect(preview).toHaveAttribute("alt", /^Ratio · \w+ \d{4}, .*: Needs \d+%, standard 50%; Wants \d+%, standard 30%; Savings \d+%, standard 20%\. fi-fore, fi-fore\.com$/);
    await expect(dialog).toContainText("This shows your household's ratio; check with whoever shares it.");

    const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Save", exact: true }).click()]);

    expect(download.suggestedFilename()).toBe(`fi-fore-ratio-${getCurrentMonth()}.png`);
    const bytes = fs.readFileSync(await download.path());    expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(bytes.length).toBeGreaterThan(5_000);
    expect(bytes.length).toBeLessThan(500_000);
    expect(bytes.readUInt32BE(16)).toBe(1200);
    expect(bytes.readUInt32BE(20)).toBe(630);
    expect(new Set(chunkTypes(bytes))).toEqual(new Set(["IHDR", "IDAT", "IEND"]));
    expect(requests.map((request) => request.url())).toEqual([]);
  });

  test("Copy puts the PNG on the clipboard", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { dialog } = await openPreview(page);

    await dialog.getByRole("button", { name: "Copy" }).click();

    await expect(dialog.getByTestId("ratio-image-status")).toHaveText("Copied.");
    const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
    expect(types).toContain("image/png");
  });

  test("draws at the fixed size on a phone too, and Escape returns focus to the menu", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { toggle, dialog } = await openPreview(page);

    await page.keyboard.press("Escape");

    await expect(dialog).toBeHidden();
    await expect(toggle).toBeFocused();
  });
});
