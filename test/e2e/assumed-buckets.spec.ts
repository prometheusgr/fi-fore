import { test, expect } from "./fixtures";
import Database from "better-sqlite3";
import { withHtmxSwap } from "./helpers/htmx";
import { getCurrentMonth } from "./helpers/test-data";

// #758: a bucket fi-fore picked (a named default or the Wants fallback) says so,
// and one click makes it the household's own choice, on every surface.

test.describe("Assumed buckets on the Categories page (#758, #2477)", () => {
  test("an assumed bucket reads · assumed, and saving it in the picker makes it the household's", async ({ page, workerBaseURL }) => {
    await page.goto(`${workerBaseURL}/api/categories?show=assumed`);
    const row = page.locator('[data-testid="category-row"]').filter({ hasText: "· assumed" }).first();
    const name = (await row.getAttribute("data-category-name")) as string;
    await expect(row.getByTestId("category-bucket")).toContainText("· assumed");

    await row.getByTestId("category-bucket-button").click();
    const picker = row.getByTestId("category-picker");
    await expect(picker.getByText("fi-fore assumed this bucket.")).toBeVisible();
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/bucket") && resp.request().method() === "PUT"),
      picker.getByTestId("category-picker-save").click(),
    ]);

    await expect(page.getByTestId("undo-notice")).toContainText(`${name} now counts toward`);
    await expect(page.locator(`[data-testid="category-row"][data-category-name="${name}"]`)).toHaveCount(0);
    await page.goto(`${workerBaseURL}/api/categories?show=all&q=${encodeURIComponent(name)}`);
    await expect(page.locator(`[data-category-name="${name}"]`).first().getByTestId("category-bucket")).not.toContainText("· assumed");
  });

  test("Sync from transactions says it picked the buckets, and the new rows read as assumed (#339)", async ({
    page,
    workerBaseURL,
    workerDbPath,
  }) => {
    const db = new Database(workerDbPath);
    try {
      db.pragma("busy_timeout = 5000");
      db.prepare(
        `INSERT INTO transactions (date, account_id, description, amount, category)
         VALUES ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Clay', -40, 'Pottery Supplies')`,
      ).run();
    } finally {
      db.close();
    }
    await page.goto(`${workerBaseURL}/api/categories`);
    let dialogs = 0;
    page.on("dialog", (dialog) => {
      dialogs += 1;
      return dialog.dismiss();
    });

    await page.getByRole("button", { name: "More for Categories" }).click();
    await Promise.all([
      page.waitForResponse((resp) => resp.url().includes("/categories/sync") && resp.request().method() === "POST"),
      page.getByRole("menuitem", { name: "Sync from transactions" }).click(),
    ]);

    await expect(page.getByTestId("categories-sync-result")).toContainText("fi-fore picked a bucket for it (shown as Assumed).");
    expect(dialogs).toBe(0);
    const row = page.locator('[data-testid="category-row"][data-category-name="Pottery Supplies"]');
    await expect(row.getByTestId("category-bucket")).toContainText("· assumed");
  });
});

test.describe("Assumed buckets on Month › Mix (#758)", () => {
  test("Month · Mix states in dollars how much of a bucket is assumed, and Review opens those rows", async ({
    page,
    workerBaseURL,
    workerDbPath,
  }) => {
    // The shared fixture leaves the transaction table empty, so this test brings its own month of spend.
    const month = getCurrentMonth();
    seedSpending(workerDbPath, month);

    await page.goto(`${workerBaseURL}/api/month/mix?month=${month}`);
    await expect(page.getByTestId("mix-actual")).toBeVisible();

    const line = page.getByTestId("mix-assumed-line").first();
    await expect(line).toContainText("Assumed ·");
    await expect(line).toContainText(/\$[\d,]+\.\d{2} of \$[\d,]+\.\d{2} counts toward/);

    const review = line.getByTestId("mix-assumed-review");
    await withHtmxSwap(page, () => review.click());
    await expect(page).toHaveURL(/bucketAssumed=/);
    await expect(page.locator("#main")).not.toBeEmpty();
  });
});

// Rent, Groceries and Entertainment are seeded with an assumed bucket, so their spend is what the line states.
function seedSpending(dbPath: string, month: string): void {
  const db = new Database(dbPath);
  try {
    db.pragma("busy_timeout = 5000");
    const insert = db.prepare(
      `INSERT INTO transactions (date, account_id, description, amount, category)
       VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, ?, ?)`,
    );
    insert.run(`${month}-02`, "Landlord", -1500, "Rent");
    insert.run(`${month}-03`, "Supermarket", -300, "Groceries");
    insert.run(`${month}-04`, "Cinema", -25, "Entertainment");
  } finally {
    db.close();
  }
}
