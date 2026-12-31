import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { categoryIdByName, createCategory, createForecast, createTransaction, getCurrentMonth } from "./helpers/test-data";

// #2477: Categories opens on what's in use, on compact rows, and is the one place a category's bucket is set.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function seed(page: Page, label: string) {
  const stamp = `${label}-${Date.now()}`;
  const used = `Kiln ${stamp}`;
  const unused = `Glaze ${stamp}`;
  const expense = await categoryIdByName(page, "Expense");
  await createCategory(page, used, expense);
  await createCategory(page, unused, expense);
  await createTransaction(page, { date: `${getCurrentMonth()}-03`, description: `CLAY ${stamp}`, amount: -25, category: used });
  return { stamp, used, unused };
}

const rowNamed = (page: Page, name: string) => page.locator(`[data-testid="category-row"][data-category-name="${name}"]`);

// A row, or a parent's own line at the head of its group.
const lineNamed = (page: Page, name: string) => page.locator(`[data-category-name="${name}"]`);

async function openMenu(page: Page, name: string) {
  await lineNamed(page, name).getByRole("button", { name: `Other actions for ${name}` }).click();
}

function noDialogs(page: Page): () => number {
  let count = 0;
  page.on("dialog", (dialog) => {
    count += 1;
    return dialog.dismiss();
  });
  return () => count;
}

test.describe("Categories page (#2477)", () => {
  test.use({ viewport: DESKTOP });

  test("opens on In use: the answer card, the chips and a compact row with its charges", async ({ page }) => {
    const { used, unused } = await seed(page, "open");
    await page.goto("/api/categories");

    await expect(page.getByTestId("page-name")).toHaveText("Categories");
    await expect(page.getByTestId("categories-answer-head")).toContainText("in use.");
    await expect(page.getByTestId("categories-show").getByRole("button", { name: /In use/ })).toHaveAttribute("aria-pressed", "true");
    await expect(rowNamed(page, used).getByTestId("category-charges")).toHaveText(/^1 charge · last .+ ›$/);
    await expect(rowNamed(page, unused)).toHaveCount(0);
    await expect(page.getByTestId("purpose-line")).toHaveCount(0);
  });

  test("Show Unused lists the unused ones muted, and search narrows the list", async ({ page }) => {
    const { stamp, unused } = await seed(page, "show");
    await page.goto("/api/categories");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("show=unused")),
      page.getByTestId("categories-show").getByRole("button", { name: /Unused/ }).click(),
    ]);
    const row = rowNamed(page, unused);
    await expect(row).toHaveClass(/is-unused/);
    await expect(row.getByTestId("category-charges")).toHaveText("No charges yet");

    await page.getByTestId("categories-search").fill(`Glaze ${stamp}`);
    await expect(page.locator('[data-testid="category-row"]')).toHaveCount(1);
    await expect(page).toHaveURL(/q=Glaze/);
  });

  test("the bucket pencil sets the category's bucket with Undo, and no confirm()", async ({ page }) => {
    const dialogs = noDialogs(page);
    const { used } = await seed(page, "bucket");
    await page.goto("/api/categories");
    const row = rowNamed(page, used);

    await row.getByRole("button", { name: `Change the bucket of ${used}` }).click();
    await row.getByTestId("category-picker-select").selectOption({ label: "Needs" });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/bucket") && r.request().method() === "PUT"),
      row.getByTestId("category-picker-save").click(),
    ]);

    await expect(page.getByTestId("undo-notice")).toContainText(`${used} now counts toward Needs · 1 charge.`);
    await expect(rowNamed(page, used).getByTestId("category-bucket")).toContainText("Needs");
    await expect(rowNamed(page, used).getByTestId("category-bucket-button")).toBeFocused();

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/bucket") && r.request().method() === "PUT"),
      page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click(),
    ]);
    await expect(rowNamed(page, used).getByTestId("category-bucket")).not.toContainText("Needs");
    expect(dialogs()).toBe(0);
  });

  test("Rename in place, and Move under another category with Undo", async ({ page }) => {
    const { stamp, used, unused } = await seed(page, "rename");
    await page.goto("/api/categories?show=all");

    await openMenu(page, unused);
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const renamed = `Slip ${stamp}`;
    await rowNamed(page, unused).getByTestId("category-picker-input").fill(renamed);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/rename")),
      page.keyboard.press("Enter"),
    ]);
    await expect(rowNamed(page, renamed)).toHaveCount(1);

    await openMenu(page, renamed);
    await page.getByRole("menuitem", { name: "Move under…" }).click();
    await rowNamed(page, renamed).getByTestId("category-picker-select").selectOption({ label: used });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/move")),
      rowNamed(page, renamed).getByTestId("category-picker-save").click(),
    ]);
    await expect(page.getByTestId("undo-notice")).toContainText(`Moved ${renamed} under ${used}.`);
    await expect(page.getByTestId("category-group").filter({ hasText: used }).locator(`[data-category-name="${renamed}"]`)).toHaveCount(1);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/move")),
      page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click(),
    ]);
    await expect(page.locator(`[data-category-name="${used}"][data-testid="category-parent-line"]`)).toHaveCount(0);
  });

  test("Delete takes an unused category with Undo; a used one says why it can't go", async ({ page }) => {
    const dialogs = noDialogs(page);
    const { used, unused } = await seed(page, "delete");
    await page.goto("/api/categories?show=all");

    await openMenu(page, used);
    await expect(rowNamed(page, used).getByTestId("category-delete")).toHaveAttribute("aria-disabled", "true");
    await expect(rowNamed(page, used).getByTestId("category-delete-disabled-reason")).toHaveText("Has 1 charge. Merge it instead.");
    await page.keyboard.press("Escape");

    await openMenu(page, unused);
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "DELETE"),
      rowNamed(page, unused).getByTestId("category-delete").click(),
    ]);
    await expect(page.getByTestId("undo-notice")).toContainText(`Deleted ${unused}.`);
    await expect(rowNamed(page, unused)).toHaveCount(0);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/restore")),
      page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click(),
    ]);
    await expect(rowNamed(page, unused)).toHaveCount(1);
    expect(dialogs()).toBe(0);
  });

  test("the Undo notice shows beside the row it's about, even far down the list", async ({ page }) => {
    await page.goto("/api/categories?show=all");
    await rowNamed(page, "Utilities").getByTestId("category-bucket-button").click();
    await page.getByTestId("category-picker-select").selectOption({ label: "Wants" });
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "PUT"),
      page.getByTestId("category-picker-save").click(),
    ]);
    await expect(page.getByTestId("undo-notice")).toBeInViewport();
    const notice = (await page.getByTestId("undo-notice").boundingBox())!;
    const row = (await rowNamed(page, "Utilities").boundingBox())!;
    expect(notice.width).toBeGreaterThan(row.width * 0.8);

    await openMenu(page, "Home Mortgage");
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "DELETE"),
      rowNamed(page, "Home Mortgage").getByTestId("category-delete").click(),
    ]);
    await expect(page.getByTestId("undo-notice")).toContainText("Deleted Home Mortgage.");
    await expect(page.getByTestId("undo-notice")).toBeInViewport();
  });

  test("an Undo the server refuses says so instead of failing silently", async ({ page }) => {
    const { unused } = await seed(page, "undofail");
    await page.goto("/api/categories?show=all");
    await page.route("**/api/categories/restore", (route) =>
      route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ success: false, error: { message: "A category with this name already exists", code: "CONFLICT" } }) }),
    );

    await openMenu(page, unused);
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "DELETE"),
      rowNamed(page, unused).getByTestId("category-delete").click(),
    ]);
    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("categories-error")).toContainText("A category with this name already exists");
  });

  test("+ New category adds one under a parent picked from the type-to-filter list", async ({ page }) => {
    const { stamp, used } = await seed(page, "new");
    await page.goto("/api/categories?show=all");

    await page.getByRole("button", { name: "+ New category" }).click();
    const form = page.getByTestId("category-new-form");
    const name = `Wheel ${stamp}`;
    await form.getByTestId("category-new-name").fill(name);
    await form.getByTestId("category-new-parent").selectOption({ label: used });
    await expect(form.getByTestId("category-new-bucket").locator("option").first()).toContainText("Same as its parent");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/categories/quick")),
      form.getByTestId("category-new-add").click(),
    ]);

    await expect(page.getByTestId("undo-notice")).toContainText(`Added ${name}.`);
    await expect(page.getByTestId("category-group").filter({ hasText: used }).locator(`[data-category-name="${name}"]`)).toHaveCount(1);
  });

  test("a picker shows unused categories in the muted style, in place (#2477)", async ({ page }) => {
    const { used, unused } = await seed(page, "picker");
    await page.goto("/api/categories?show=all");
    await page.getByRole("button", { name: "+ New category" }).click();
    const parent = page.getByTestId("category-new-parent");

    await expect(parent.locator("option", { hasText: unused })).toHaveClass("category-unused");
    await expect(parent.locator("option", { hasText: used })).not.toHaveClass("category-unused");
    const muted = await parent.locator("option", { hasText: unused }).evaluate((el) => getComputedStyle(el).color);
    const normal = await parent.locator("option", { hasText: used }).evaluate((el) => getComputedStyle(el).color);
    expect(muted).not.toBe(normal);
  });

  test("Budget Rules no longer maps categories; it links here", async ({ page }) => {
    await page.goto("/budget-rules/config");
    await expect(page.getByText("Category Mappings", { exact: true })).toHaveCount(0);
    await page.getByTestId("budget-rules-categories-link").getByRole("link", { name: "Categories ›" }).click();
    await expect(page).toHaveURL(/\/api\/categories$/);
  });

  test("Transactions' No bucket links to the category's row with its picker open (#1308)", async ({ page }) => {
    const stamp = `nobucket-${Date.now()}`;
    const category = `Loom ${stamp}`;
    await createCategory(page, category);
    await createTransaction(page, { date: `${getCurrentMonth()}-04`, description: `YARN ${stamp}`, amount: -12, category });
    await page.goto(`/api/transactions?categoryLeaf=${encodeURIComponent(category)}`);

    await page.getByTestId("txn-row-bucket-link").first().click();

    await expect(page).toHaveURL(/bucketFor=Loom/);
    const row = page.locator(`[data-category-name="${category}"]`).first();
    await expect(row.getByTestId("category-picker")).toBeVisible();
    await expect(row.getByTestId("category-picker-select")).toBeFocused();
  });
});

// #2478: Merge into… retires a used category; its charges, plan lines and rules move, with one Undo.
async function mergeInto(page: Page, name: string, target: string, children?: "keep") {
  await openMenu(page, name);
  await page.getByRole("menuitem", { name: "Merge into…" }).click();
  const row = lineNamed(page, name);
  await row.getByTestId("category-picker-select").selectOption({ label: target });
  if (children) await row.getByRole("radio", { name: /^Where .+ is now/ }).check();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/merge") && r.request().method() === "POST"),
    row.getByTestId("category-picker-save").click(),
  ]);
}

test.describe("Categories: Merge into… (#2478)", () => {
  test.use({ viewport: DESKTOP });

  test("merges a used category's charge and plan line into another, says what moved, and Undo puts it all back", async ({ page }) => {
    const dialogs = noDialogs(page);
    const { used, unused } = await seed(page, "merge");
    await createForecast(page, { category: used, amount: -40, frequency: "monthly" });
    await page.goto("/api/categories?show=all");

    await openMenu(page, used);
    await page.getByRole("menuitem", { name: "Merge into…" }).click();
    await expect(rowNamed(page, used).getByTestId("category-merge-moves")).toHaveText(`Moves 1 charge and 1 plan line there, then removes ${used}.`);
    await page.keyboard.press("Escape");

    await mergeInto(page, used, unused);
    await expect(page.getByTestId("undo-notice")).toContainText(`Merged ${used} into ${unused} · 1 charge, 1 plan line moved`);
    await expect(rowNamed(page, used)).toHaveCount(0);
    await expect(rowNamed(page, unused).getByTestId("category-charges")).toHaveText(/^1 charge/);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/merge/undo")),
      page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click(),
    ]);
    await expect(rowNamed(page, used).getByTestId("category-charges")).toHaveText(/^1 charge/);
    await expect(rowNamed(page, unused).getByTestId("category-charges")).toHaveText("No charges yet");
    expect(dialogs()).toBe(0);
  });

  test("merging a parent asks where its children go, and keeping them leaves them where the parent stood", async ({ page }) => {
    const { stamp, used, unused } = await seed(page, "merge-parent");
    const child = `Raku ${stamp}`;
    await createCategory(page, child, await categoryIdByName(page, used));
    await page.goto("/api/categories?show=all");

    await openMenu(page, used);
    await page.getByRole("menuitem", { name: "Merge into…" }).click();
    const choices = lineNamed(page, used).getByTestId("category-merge-children");
    await expect(choices.getByRole("radio", { name: "Under the category you pick" })).toBeChecked();
    await expect(choices.getByRole("radio", { name: `Where ${used} is now, under Expense` })).not.toBeChecked();
    await page.keyboard.press("Escape");

    await mergeInto(page, used, unused, "keep");
    await expect(page.getByTestId("undo-notice")).toContainText("1 category");
    const kept = page.locator(`[data-category-name="${child}"]`);
    await expect(kept).toHaveAttribute("data-parent-id", String(await categoryIdByName(page, "Expense")));
  });

  test("Merge into… isn't offered on Income or Expense", async ({ page }) => {
    await page.goto("/api/categories?show=all");
    const expense = page.locator('[data-category-name="Expense"]').first();
    await expense.getByRole("button", { name: "Other actions for Expense" }).click();
    await expect(expense.getByTestId("category-rename")).toBeVisible();
    await expect(expense.getByTestId("category-merge")).toHaveCount(0);
  });
});

test.describe("Categories at phone width (#2477)", () => {
  test.use({ viewport: PHONE });

  test("fits 390 px with no sideways scroll, rows fold to three lines, and later groups fold", async ({ page }) => {
    const { used } = await seed(page, "phone");
    await page.goto("/api/categories?show=all");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    const row = rowNamed(page, used);
    const name = (await row.getByTestId("category-name").boundingBox())!;
    const bucket = (await row.getByTestId("category-bucket").boundingBox())!;
    const charges = (await row.getByTestId("category-charges").boundingBox())!;
    expect(bucket.y).toBeGreaterThan(name.y);
    expect(charges.y).toBeGreaterThan(bucket.y);
    const icon = (await row.locator(".txn-row-icon").boundingBox())!;
    expect(icon.y).toBeLessThan(bucket.y);

    const groups = page.getByTestId("category-group");
    expect(await groups.count()).toBeGreaterThan(2);
    await expect(groups.nth(0)).toHaveAttribute("open", "");
    await expect(groups.nth(1)).toHaveAttribute("open", "");
    await expect(groups.nth(2)).not.toHaveAttribute("open", "");
  });

  test("a change in a folded group keeps that group open, so its Undo shows", async ({ page }) => {
    await page.goto("/api/categories?show=all");
    const group = page.getByTestId("category-group").filter({ has: rowNamed(page, "Utilities") });
    await expect(group).not.toHaveAttribute("open", "");
    await group.locator("summary").click();
    await rowNamed(page, "Utilities").getByTestId("category-bucket-button").click();
    await page.getByTestId("category-picker-select").selectOption({ label: "Wants" });
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "PUT"),
      page.getByTestId("category-picker-save").click(),
    ]);
    await expect(page.getByTestId("undo-notice")).toBeInViewport();
    await expect(rowNamed(page, "Utilities").getByTestId("category-bucket-button")).toBeFocused();
  });

  test("a row's picker fits the screen (#2459)", async ({ page }) => {
    const { used } = await seed(page, "phone-picker");
    await page.goto("/api/categories");
    const row = rowNamed(page, used);

    await openMenu(page, used);
    await page.getByRole("menuitem", { name: "Move under…" }).click();
    await expect(row.getByTestId("category-picker")).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const box = (await row.getByTestId("category-picker").boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
  });
  test.describe("on a touch screen", () => {
    test.use({ viewport: PHONE, hasTouch: true });

    test("Merge into… fits the screen, with thumb-sized choices, and merges (#2478)", async ({ page }) => {
      const { stamp, used, unused } = await seed(page, "phone-merge");
      await createCategory(page, `Raku ${stamp}`, await categoryIdByName(page, used));
      await page.goto("/api/categories?show=all");
      const row = lineNamed(page, used);
      const group = page.getByTestId("category-group").filter({ has: row });
      if ((await group.getAttribute("open")) === null) await group.locator("summary").click();

      await openMenu(page, used);
      await page.getByRole("menuitem", { name: "Merge into…" }).click();
      await expect(row.getByTestId("category-picker")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const box = (await row.getByTestId("category-picker").boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
      for (const choice of await row.locator(".txn-row-scope-option").all()) {
        expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await page.keyboard.press("Escape");

      await mergeInto(page, used, unused);
      await expect(page.getByTestId("undo-notice")).toBeInViewport();
      await expect(page.getByTestId("undo-notice")).toContainText(`Merged ${used} into ${unused}`);
    });
  });
});
