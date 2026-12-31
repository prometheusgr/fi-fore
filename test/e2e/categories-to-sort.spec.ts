import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { categoryIdByName, createCategory, createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2480: To sort on Categories files a merchant's charges, and with Always makes its rule; Make a rule on a category a merchant always lands in.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function seedMerchant(page: Page, label: string) {
  await seedOnboardedHousehold(page);
  const stamp = `${label}${Date.now()}`;
  const merchant = `GYM ${stamp}`;
  const category = `Fitness ${stamp}`;
  await createCategory(page, category, await categoryIdByName(page, "Expense"));
  const month = getCurrentMonth();
  for (const day of ["02", "03", "04"]) {
    await createTransaction(page, { date: `${month}-${day}`, description: `${merchant} #${day}`, amount: -39 });
  }
  return { merchant, category, categoryId: await categoryIdByName(page, category) };
}

const sortRow = (page: Page, merchant: string) => page.locator(`[data-testid="to-sort-row"][data-pattern="${merchant}"]`);

async function chooseCategory(page: Page, merchant: string, categoryId: number) {
  const row = sortRow(page, merchant);
  await row.getByTestId("to-sort-choose").click();
  await row.getByTestId("to-sort-category").selectOption(String(categoryId));
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/categories/to-sort") && r.request().method() === "POST"),
    row.getByTestId("to-sort-save").click(),
  ]);
}

test.describe("To sort (#2480)", () => {
  test.use({ viewport: DESKTOP });

  test("lists a merchant once with its charges, Always ticked and Choose category", async ({ page }) => {
    const { merchant } = await seedMerchant(page, "list");
    await page.goto("/api/categories?show=to-sort");

    await expect(page.getByTestId("categories-show").getByRole("button", { name: /To sort/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("to-sort-head")).toContainText("Paired transfers aren't counted here");
    const row = sortRow(page, merchant);
    await expect(row.getByTestId("to-sort-facts")).toHaveText(/^3 charges · \$39\.00 each · .+ to .+$/);
    await expect(row.getByTestId("to-sort-always")).toBeChecked();
    await expect(row.getByRole("button", { name: `Choose a category for ${merchant}` })).toBeVisible();
  });

  test("Choose category with Always files the charges and makes the rule; one Undo takes both back", async ({ page }) => {
    const { merchant, category, categoryId } = await seedMerchant(page, "always");
    await page.goto("/api/categories?show=to-sort");

    await chooseCategory(page, merchant, categoryId);

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText(`Filed 3 charges in ${category}. New ${merchant} charges file there too.`);
    await expect(sortRow(page, merchant)).toHaveCount(0);
    const withRules = await (await page.request.get("/api/categories?show=with-rules")).text();
    expect(withRules).toContain(`<b>${merchant}</b>`);

    await withHtmxSwap(page, () => notice.getByRole("button", { name: "Undo" }).click());
    await expect(sortRow(page, merchant)).toHaveCount(1);
    expect(await (await page.request.get("/api/categories?show=with-rules")).text()).not.toContain(`<b>${merchant}</b>`);
  });

  test("with Always on a merchant a rule already files, it files them by hand and makes no claim about new charges", async ({ page }) => {
    const { merchant, category, categoryId } = await seedMerchant(page, "ruled");
    const other = `Other ${Date.now()}`;
    await createCategory(page, other, await categoryIdByName(page, "Expense"));
    await page.request.post("/api/category-rules", { data: { pattern: merchant, categoryId: await categoryIdByName(page, other) } });
    await createTransaction(page, { date: `${getCurrentMonth()}-05`, description: `${merchant} #05`, amount: -39, category: "Uncategorized" });
    await page.goto("/api/categories?show=to-sort");

    await chooseCategory(page, merchant, categoryId);

    await expect(page.getByTestId("undo-notice")).toContainText(`in ${category}.`);
    await expect(page.getByTestId("undo-notice")).not.toContainText("file there too");
  });

  test("without Always the charges are filed and no rule is made", async ({ page }) => {
    const { merchant, category, categoryId } = await seedMerchant(page, "once");
    await page.goto("/api/categories?show=to-sort");
    await sortRow(page, merchant).getByTestId("to-sort-always").uncheck();

    await chooseCategory(page, merchant, categoryId);

    await expect(page.getByTestId("undo-notice")).toHaveText(new RegExp(`Filed 3 charges in ${category}\\.`));
    expect(await (await page.request.get("/api/categories?show=with-rules")).text()).not.toContain(`<b>${merchant}</b>`);
  });

  test("Make a rule shows on a category a merchant always lands in, and one click makes it", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const stamp = `${Date.now()}`;
    const category = `Bistro ${stamp}`;
    // Digits read as a store number and drop out of the pattern, so the merchant's name is letters.
    const merchant = `CORNER BISTRO ${String.fromCharCode(...[...stamp.slice(-6)].map((d) => 65 + Number(d)))}`;
    await createCategory(page, category, await categoryIdByName(page, "Expense"));
    for (const day of ["05", "06", "07"]) {
      await createTransaction(page, { date: `${getCurrentMonth()}-${day}`, description: merchant, amount: -21, category });
    }
    await page.goto("/api/categories");
    const row = page.locator(`[data-testid="category-row"][data-category-name="${category}"]`);
    await expect(row.getByTestId("category-rule-suggestion")).toHaveText(`${merchant}: 3 charges, always here, no rule yet`);

    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/category-rules") && r.request().method() === "POST"),
      row.getByTestId("category-rule-make").click(),
    ]);

    await expect(page.getByTestId("undo-notice")).toContainText(`Rule made: ${merchant} files into ${category}.`);
    await expect(row.getByTestId("category-rule-make")).toHaveCount(0);
    await expect(row.getByTestId("category-rule-line")).toContainText(merchant);
  });

  test("Transactions says how many charges have no category, linking to To sort (#769)", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto("/api/transactions");
    await expect(page.getByTestId("uncategorized-merchants-line")).toHaveCount(0);
    const { merchant } = await seedMerchant(page, "txn");
    await page.goto("/api/transactions");

    await expect(page.getByTestId("uncategorized-merchants-line")).toContainText("3 transactions have no category.");
    await withHtmxSwap(page, () => page.getByTestId("uncategorized-merchants-link").click());
    await expect(page).toHaveURL(/show=to-sort/);
    await expect(sortRow(page, merchant)).toHaveCount(1);
  });

  test("Days' Needs review lands on To sort over its month (#2425)", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const month = getCurrentMonth();
    for (const day of ["01", "02"]) {
      await createTransaction(page, { date: `${month}-${day}`, description: "E2E 2480 THIS MONTH", amount: -5 });
    }
    await createTransaction(page, { date: `${getPreviousMonth()}-15`, description: "E2E 2480 LAST MONTH", amount: -5 });

    await page.goto(`/days?month=${month}&tab=review`);
    await expect(page.getByTestId("uncategorized-merchants-line")).toContainText("2 transactions have no category.");
    await withHtmxSwap(page, () => page.getByTestId("uncategorized-merchants-link").click());

    await expect(page).toHaveURL(/show=to-sort&dateFrom=/);
    await expect(page.getByTestId("to-sort-row")).toHaveCount(1);
    await expect(page.getByTestId("to-sort-row")).toContainText("E2E 2480 THIS MONTH");
  });

  test("Days' Needs review shows no line when every charge has a category (#2425)", async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto(`/days?month=${getCurrentMonth()}&tab=review`);
    await expect(page.locator("#needs-review")).toBeVisible();
    await expect(page.getByTestId("uncategorized-merchants-line")).toHaveCount(0);
  });

  test("the old merchant list's address opens To sort", async ({ page }) => {
    const { merchant } = await seedMerchant(page, "old");
    await page.goto("/api/transactions?category=__no_category__&viewMode=merchants");
    await expect(page).toHaveURL(/\/api\/categories\?show=to-sort$/);
    await expect(sortRow(page, merchant)).toHaveCount(1);
  });

  test("a short merchant says what else Always would file (#904)", async ({ page }) => {
    await seedOnboardedHousehold(page);
    const stamp = `904${Date.now()}`;
    for (const merchant of [`${stamp}-M1`, `${stamp}-M10`]) {
      for (const day of ["01", "02"]) {
        await createTransaction(page, { date: `${getCurrentMonth()}-${day}`, description: `${merchant} #210${day}`, amount: -10 });
      }
    }
    await page.goto("/api/categories?show=to-sort");
    const short = sortRow(page, `${stamp}-M1`);
    await expect(short.getByTestId("uncategorized-merchant-overlap")).toContainText(`Review first: it also covers “${stamp}-M10”`);
    await expect(short.getByTestId("to-sort-always")).toHaveAttribute("aria-describedby", /to-sort-breadth-/);
  });
});

test.describe("To sort on a phone (#2480)", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("rows stack, fit the screen, and take a thumb; the picker files them", async ({ page }) => {
    const { merchant, category, categoryId } = await seedMerchant(page, "phone");
    await page.goto("/api/categories?show=to-sort");
    const row = sortRow(page, merchant);
    await expect(row).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect((await row.getByTestId("to-sort-choose").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await row.locator(".to-sort-always").boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await row.getByTestId("to-sort-choose").click();
    const picker = row.getByTestId("to-sort-picker");
    await expect(picker).toBeVisible();
    const box = (await picker.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);

    await chooseCategory(page, merchant, categoryId);
    await expect(page.getByTestId("undo-notice")).toBeInViewport();
    await expect(page.getByTestId("undo-notice")).toContainText(`Filed 3 charges in ${category}.`);
  });
});
