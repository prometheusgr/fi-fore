import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2442: the bucket picker's scope (#2424) and the bucket chip's wording on the Transactions page's shared row (#2428).

const CATEGORY_BUCKET = /\/api\/transaction-rows\/\d+\/category-bucket$/;

interface Seeded {
  stamp: string;
  category: string;
  firstId: number;
  secondId: number;
}

async function seed(page: Page): Promise<Seeded> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-2442-${stamp}`;
  await createCategory(page, category);
  const date = `${getCurrentMonth()}-05`;
  const first = await createTransaction(page, { date, description: `FIRST ${stamp}`, amount: -42.5, category });
  const second = await createTransaction(page, { date, description: `SECOND ${stamp}`, amount: -7, category });
  return { stamp, category, firstId: first.id, secondId: second.id };
}

const rowFor = (page: Page, description: string): Locator =>
  page.locator('[data-testid="txn-row"][data-surface="transactions"]').filter({ hasText: description });

const bucketValue = (row: Locator): Locator => row.locator('[data-fact="bucket"] .txn-row-value');

async function openList(page: Page, stamp: string): Promise<void> {
  await page.goto(`/api/transactions?description=${encodeURIComponent(stamp)}`);
}

async function bucketId(page: Page, transactionId: number, name: string): Promise<number> {
  const html = await (await page.request.get(`/api/transaction-rows/${transactionId}/picker?field=bucket`)).text();
  const match = new RegExp(`<option value="(\\d+)"[^>]*>\\s*${name}\\s*</option>`).exec(html);
  expect(match, `bucket ${name} in the picker`).not.toBeNull();
  return Number(match![1]);
}

async function chooseBucket(page: Page, row: Locator, bucket: string, scope?: string): Promise<void> {
  await row.getByTestId("transaction-bucket-button").click();
  const picker = row.getByTestId("txn-row-picker");
  await picker.getByTestId("txn-row-select").selectOption({ label: bucket });
  if (scope) await picker.getByLabel(scope).check();
  await picker.getByTestId("txn-row-save").click();
}

test.describe("Transactions › bucket scope and wording (#2442)", () => {
  test("Every charge of a category: both rows move, and Undo puts both back", async ({ page }) => {
    const { stamp, category } = await seed(page);
    await openList(page, stamp);
    const row = rowFor(page, `FIRST ${stamp}`);
    const second = rowFor(page, `SECOND ${stamp}`);
    await expect(bucketValue(second)).toHaveText("No bucket");

    await row.getByTestId("transaction-bucket-button").click();
    const picker = row.getByTestId("txn-row-picker");
    await expect(picker.getByLabel(`Every ${category} charge`)).toBeChecked();
    await picker.getByTestId("txn-row-select").selectOption({ label: "Wants" });
    await Promise.all([
      page.waitForResponse((r) => CATEGORY_BUCKET.test(r.url()) && r.request().method() === "PATCH" && r.ok()),
      picker.getByTestId("txn-row-save").click(),
    ]);

    await expect(bucketValue(second)).toHaveText("Wants");
    await expect(bucketValue(row)).toHaveText("Wants");
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText(`${category} now counts toward Wants · 2 charges.`);

    await Promise.all([
      page.waitForResponse((r) => /category-bucket\/undo$/.test(r.url()) && r.request().method() === "POST" && r.ok()),
      notice.getByRole("button", { name: "Undo" }).click(),
    ]);
    await expect(bucketValue(second)).toHaveText("No bucket");
    await expect(bucketValue(row)).toHaveText("No bucket");
  });

  test("This charge only overrides just the one row", async ({ page }) => {
    const { stamp } = await seed(page);
    await openList(page, stamp);
    const row = rowFor(page, `FIRST ${stamp}`);
    const second = rowFor(page, `SECOND ${stamp}`);

    await chooseBucket(page, row, "Wants", "This charge only");

    await expect(rowFor(page, `FIRST ${stamp}`).locator(".txn-row-override")).toHaveText("Override");
    await expect(bucketValue(rowFor(page, `FIRST ${stamp}`))).toHaveText("Wants");
    await expect(bucketValue(second)).toHaveText("No bucket");
    await expect(second.locator(".txn-row-override")).toHaveCount(0);
  });

  test("a starter-guess bucket reads · assumed", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const category = `E2E-2442-assumed-${stamp}`;
    const res = await page.request.post("/api/categories/quick", { data: { name: category, bucket: "default" } });
    expect(res.ok()).toBe(true);
    await createTransaction(page, {
      date: `${getCurrentMonth()}-05`,
      description: `ASSUMED ${stamp}`,
      amount: -9,
      category,
    });

    await openList(page, stamp);

    await expect(rowFor(page, `ASSUMED ${stamp}`).locator('[data-fact="bucket"] .txn-row-bucket-source')).toHaveText(
      "· assumed",
    );
  });

  test("a bucket from the account's default reads · from account", async ({ page }) => {
    const { stamp, firstId } = await seed(page);
    const account = `E2E-2442-Acct-${stamp}`;
    const made = await page.request.post("/api/accounts", { data: { name: account, account_type: "cash" } });
    expect(made.ok()).toBe(true);
    const accountId = (await made.json()).data.accountId;
    await createTransaction(page, {
      date: `${getCurrentMonth()}-06`,
      account,
      description: `ACCOUNT ${stamp}`,
      amount: -5,
      category: `E2E-2442-${stamp}`,
    });
    const needsId = await bucketId(page, firstId, "Needs");
    const res = await page.request.post(`/budget-rules/accounts/${accountId}/default-rule-category`, {
      data: { ruleCategoryId: needsId },
    });
    expect(res.ok()).toBe(true);

    await openList(page, stamp);

    const row = rowFor(page, `ACCOUNT ${stamp}`);
    await expect(bucketValue(row)).toHaveText("Needs");
    await expect(row.locator('[data-fact="bucket"] .txn-row-bucket-source')).toHaveText("· from account");
  });
});
