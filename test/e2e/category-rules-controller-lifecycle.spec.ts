import type { Page, Request } from "@playwright/test";
import { test, expect } from "./fixtures";
import { categoryIdByName, createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";

/**
 * #538: category-rules-controller.js binds once on load and once per swap,
 * with no inline handlers in the cells and bar it drives.
 */

test.describe("Category rules - Controller Lifecycle", () => {
  async function seed(page: Page, label: string) {
    const stamp = `${label}-${Date.now()}`;
    const category = `E2E-RULE-LC-${stamp}`;
    const description = `LIFECYCLE ${stamp}`;
    await createCategory(page, category);
    for (const day of ["01", "02"]) {
      await createTransaction(page, { date: `${getCurrentMonth()}-${day}`, description, amount: -5 });
    }
    return { category, description };
  }

  async function offerFor(page: Page, category: string, description: string) {
    const row = page.locator('[data-testid="txn-row"]', { hasText: description }).first();
    await row.locator('[data-testid="transaction-category-button"]').click();
    await row.locator('[data-testid="txn-row-select"]').selectOption(category);
    await row.locator('[data-testid="txn-row-save"]').click();
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();
  }

  async function countRulePosts(page: Page, action: () => Promise<void>) {
    let posts = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/category-rules")) posts++;
    });
    await action();
    return () => posts;
  }

  test("initializes on first load: one save per click", async ({ page }) => {
    const { category, description } = await seed(page, "load");
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}`);
    await page.waitForLoadState("networkidle");

    await offerFor(page, category, description);
    const posts = await countRulePosts(page, () => page.getByTestId("rule-offer-always").click());

    await expect(page.getByTestId("rule-notice")).toBeVisible();
    expect(posts()).toBe(1);
  });

  test("re-initializes after htmx swaps without double binding", async ({ page }) => {
    const { category, description } = await seed(page, "swap");
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}`);
    await page.waitForLoadState("networkidle");
    await withHtmxSwap(page, () =>
      page.getByTestId("nav-bar").getByRole("link", { name: "Check-in", exact: true }).click(),
    );
    await withHtmxSwap(page, () =>
      page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click(),
    );

    await offerFor(page, category, description);
    const posts = await countRulePosts(page, () => page.getByTestId("rule-offer-always").click());

    await expect(page.getByTestId("rule-notice")).toBeVisible();
    expect(posts()).toBe(1);
  });

  // #772: the change-your-rule bar drives #770's PATCH; a re-init after swaps must not
  // double-send it.
  test("the change-your-rule bar sends one update per click after swaps (#772)", async ({ page }) => {
    const stamp = `772lc-${Date.now()}`;
    const pattern = `VONS ${stamp}`;
    const ruleCategory = `E2E-772LC-A-${stamp}`;
    const targetCategory = `E2E-772LC-B-${stamp}`;
    await createCategory(page, ruleCategory);
    await createCategory(page, targetCategory);
    await createCategory(page, "Uncategorized");
    for (const day of ["01", "02"]) {
      await createTransaction(page, { date: `${getCurrentMonth()}-${day}`, description: pattern, amount: -5 });
    }
    const categories = await (await page.request.get("/api/categories/list")).json();
    const ruleCategoryId = (categories.data || categories).find((c: { name: string }) => c.name === ruleCategory).id;
    await page.request.post("/api/category-rules", { data: { pattern, categoryId: ruleCategoryId } });

    await page.goto(`/api/transactions?description=${encodeURIComponent(pattern)}`);
    await page.waitForLoadState("networkidle");
    await withHtmxSwap(page, () =>
      page.getByTestId("nav-bar").getByRole("link", { name: "Check-in", exact: true }).click(),
    );
    await withHtmxSwap(page, () =>
      page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click(),
    );

    const row = page.locator('[data-testid="txn-row"]', { hasText: pattern }).first();
    await row.locator('[data-testid="transaction-category-button"]').click();
    await row.locator('[data-testid="txn-row-select"]').selectOption(targetCategory);
    await row.locator('[data-testid="txn-row-save"]').click();
    await expect(page.getByTestId("rule-offer-bar")).toContainText(
      `Change your rule for “${pattern}” to ${targetCategory}?`,
    );

    let updates = 0;
    page.on("request", (request) => {
      if (request.method() === "PATCH" && /\/api\/category-rules\/\d+/.test(request.url())) updates++;
    });
    await page.getByTestId("rule-offer-update").click();

    await expect(page.getByTestId("rule-notice")).toContainText("Rule updated. 1 changed.");
    expect(updates).toBe(1);
  });

  async function countPreviews(page: Page, action: () => Promise<void>) {
    let previews = 0;
    const count = (request: Request) => {
      if (request.url().includes("/api/category-rules/preview")) previews++;
    };
    page.on("request", count);
    const answered = page.waitForResponse((r) => r.url().includes("/api/category-rules/preview"));
    await action();
    // Fires the debounced preview now; a doubled handler would send its second request in the same flush.
    await page.clock.runFor(1000);
    await answered;
    page.off("request", count);
    return previews;
  }

  test("pattern field and Use full description fire one preview each after a swap (#767)", async ({ page }) => {
    const { category, description } = await seed(page, "preview");
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}`);
    await page.waitForLoadState("networkidle");
    await withHtmxSwap(page, () =>
      page.getByTestId("nav-bar").getByRole("link", { name: "Check-in", exact: true }).click(),
    );
    await withHtmxSwap(page, () =>
      page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click(),
    );
    await offerFor(page, category, description);
    await page.clock.install();

    const typed = await countPreviews(page, () => page.getByTestId("rule-offer-pattern").fill("LIFECYCLE"));
    expect(typed).toBe(1);

    const restored = await countPreviews(page, () => page.getByTestId("rule-offer-pattern-full").click());
    expect(restored).toBe(1);
    await expect(page.getByTestId("rule-offer-pattern")).toHaveValue(description);
  });

  test("no inline handlers on the pattern field and its link (#767)", async ({ page }) => {
    const { category, description } = await seed(page, "preview-inline");
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}`);
    await page.waitForLoadState("networkidle");
    await offerFor(page, category, description);

    await expect(page.getByTestId("rule-offer-bar").locator("[onclick], [oninput], [onchange]")).toHaveCount(0);
  });

  test("no inline handlers on the category cells or the bar", async ({ page }) => {
    const { category, description } = await seed(page, "inline");
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}`);
    await page.waitForLoadState("networkidle");

    await expect(page.locator(".transaction-category [onclick], .transaction-category [onchange]")).toHaveCount(0);
    await offerFor(page, category, description);
    await expect(page.locator('[data-controller="category-rules"] [onclick]')).toHaveCount(0);
  });
});

test.describe("Category rules - Needs Review (#768)", () => {
  async function seedDays(page: Page, label: string) {
    const stamp = `${label}-${Date.now()}`;
    const category = `E2E-768-LC-${stamp}`;
    const description = `LC768 ${stamp}`;
    await createCategory(page, category);
    await createCategory(page, "Uncategorized");
    for (const day of ["01", "02"]) {
      await createTransaction(page, { date: `${getCurrentMonth()}-${day}`, description: `${description} ${day}`, amount: -5 });
    }
    return { category, description };
  }

  async function offerOnDays(page: Page, category: string, description: string) {
    const row = page.locator("#needs-review-section .unmatched-transaction-row", { hasText: description }).first();
    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-select").selectOption(category);
    await row.getByTestId("txn-row-save").click();
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();
  }

  test("binds once after htmx swaps into Days, with no inline handlers; the reload keeps one bar", async ({ page }) => {
    const { category, description } = await seedDays(page, "swap");
    await page.goto("/api/setup");
    await withHtmxSwap(page, () =>
      page.getByTestId("nav-bar").getByRole("link", { name: "Check-in", exact: true }).click(),
    );

    await offerOnDays(page, category, description);
    await expect(page.locator('[id="rule-offer-slot"]')).toHaveCount(1);
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(1);
    await expect(page.locator('[data-controller="category-rules"] [onclick]')).toHaveCount(0);

    const posts = await countRulePostsOnPage(page, () => page.getByTestId("rule-offer-always").click());
    await expect(page.getByTestId("rule-notice")).toBeVisible();
    expect(posts()).toBe(1);
  });

  test("leaving Days drops the bar's slot, so Transactions keeps its own", async ({ page }) => {
    const { category, description } = await seedDays(page, "leave");
    await page.goto("/days");
    await page.waitForLoadState("networkidle");
    await offerOnDays(page, category, description);
    await page.waitForLoadState("networkidle");

    await withHtmxSwap(page, () =>
      page.getByTestId("nav-bar").getByTestId("nav-item-transactions").click(),
    );
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
    await expect(page.locator('[id="rule-offer-slot"]')).toHaveCount(1);
    await expect(page.locator('#main [id="rule-offer-slot"]')).toHaveCount(1);
  });
});

async function countRulePostsOnPage(page: Page, action: () => Promise<void>) {
  let posts = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/category-rules")) posts++;
  });
  await action();
  return () => posts;
}

test.describe("To sort and Make a rule - Controller Lifecycle (#2480)", () => {
  async function seed(page: Page, label: string) {
    const stamp = `${label}-${Date.now()}`;
    const category = `E2E-2480-LC-${stamp}`;
    const merchant = `MERCHANT-${stamp}`;
    await createCategory(page, category, await categoryIdByName(page, "Expense"));
    for (const day of ["01", "02", "03"]) {
      await createTransaction(page, { date: `${getCurrentMonth()}-${day}`, description: `${merchant} #210${day}`, amount: -5 });
    }
    return { category, merchant, categoryId: await categoryIdByName(page, category) };
  }

  const repeatInit = (page: Page) =>
    page.evaluate(() => {
      for (let i = 0; i < 3; i += 1) document.dispatchEvent(new Event("htmx:afterSwap"));
    });

  test("after the link swaps To sort in and repeated init, Choose category opens one picker and files once", async ({ page }) => {
    const { merchant, categoryId } = await seed(page, "sort");
    await page.goto("/api/transactions");
    await withHtmxSwap(page, () => page.getByTestId("uncategorized-merchants-link").click());
    await expect(page).toHaveURL(/show=to-sort/);
    await repeatInit(page);
    await expect(page.locator('[data-testid="to-sort"] [onclick], [data-testid="to-sort"] [onchange]')).toHaveCount(0);

    let posts = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/categories/to-sort")) posts++;
    });
    const row = page.locator(`[data-testid="to-sort-row"][data-pattern="${merchant}"]`);
    await row.getByTestId("to-sort-choose").click();
    await expect(row.getByTestId("to-sort-picker")).toHaveCount(1);
    await row.getByTestId("to-sort-category").selectOption(String(categoryId));
    await row.getByTestId("to-sort-save").click();

    await expect(page.getByTestId("undo-notice")).toContainText("Filed 3 charges");
    expect(posts).toBe(1);
  });

  test("after repeated init, Make a rule posts once", async ({ page }) => {
    const stamp = `make-${Date.now()}`;
    const category = `E2E-2480-LC-${stamp}`;
    const merchant = `BISTRO-${stamp}`;
    await createCategory(page, category, await categoryIdByName(page, "Expense"));
    for (const day of ["01", "02", "03"]) {
      await createTransaction(page, { date: `${getCurrentMonth()}-${day}`, description: merchant, amount: -5, category });
    }
    await page.goto("/api/categories");
    await repeatInit(page);

    let posts = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/category-rules")) posts++;
    });
    const row = page.locator(`[data-testid="category-row"][data-category-name="${category}"]`);
    await row.getByTestId("category-rule-make").click();

    await expect(page.getByTestId("undo-notice")).toContainText(`Rule made: ${merchant}`);
    expect(posts).toBe(1);
  });
});

test.describe("Rules on Categories - Controller Lifecycle (#2479)", () => {
  async function seed(page: Page) {
    const stamp = `lc2479-${Date.now()}`;
    const category = `E2E-2479-LC-${stamp}`;
    const pattern = `LC2479 ${stamp}`;
    await createCategory(page, "Uncategorized");
    await createCategory(page, category, await categoryIdByName(page, "Expense"));
    await createTransaction(page, { date: `${getCurrentMonth()}-01`, description: pattern, amount: -5 });
    await createTransaction(page, { date: `${getCurrentMonth()}-02`, description: pattern, amount: -6 });
    return { category, pattern };
  }

  async function swapToAll(page: Page, category: string) {
    await page.goto(`/api/categories?q=${encodeURIComponent(category)}`);
    await page.evaluate(() => {
      for (let i = 0; i < 3; i += 1) document.dispatchEvent(new Event("htmx:afterSwap"));
    });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("show=all")),
      page.getByTestId("categories-show").getByRole("button", { name: /All/ }).click(),
    ]);
    await expect(page.locator('[data-controller="category-edit"] [onclick], [data-controller="category-edit"] [oninput]')).toHaveCount(0);
    return page.locator(`[data-testid="category-row"][data-category-name="${category}"]`);
  }

  test("after htmx swaps, Add a rule opens one form, fetches its evidence once and posts once", async ({ page }) => {
    const { category, pattern } = await seed(page);
    const row = await swapToAll(page, category);
    let posts = 0;
    let evidence = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/category-rules")) posts++;
      if (request.url().includes("/api/category-rules/evidence")) evidence++;
    });

    await row.getByRole("button", { name: `Other actions for ${category}` }).click();
    await row.getByRole("menuitem", { name: "Add a rule" }).click();
    await expect(row.getByTestId("category-picker")).toHaveCount(1);
    await row.getByTestId("category-rule-pattern").fill(pattern);
    await expect(row.getByTestId("category-rule-evidence")).toContainText("Matches 2 charges now");
    await row.getByTestId("category-picker-save").click();

    await expect(page.getByTestId("undo-notice")).toContainText("Rule saved. 2 changed.");
    expect(evidence).toBe(1);
    expect(posts).toBe(1);
  });

  test("after htmx swaps, a rule's pencil opens one form and Remove deletes once", async ({ page }) => {
    const { category, pattern } = await seed(page);
    await page.request.post("/api/category-rules", { data: { pattern, categoryId: await categoryIdByName(page, category) } });
    const row = await swapToAll(page, category);
    let deletes = 0;
    page.on("request", (request) => {
      if (request.method() === "DELETE" && request.url().includes("/api/category-rules/")) deletes++;
    });

    await row.getByTestId("category-rule-edit").click();
    await expect(row.getByTestId("category-picker")).toHaveCount(1);
    await row.getByTestId("category-rule-remove").click();

    await expect(page.getByTestId("undo-notice")).toContainText("Rule removed.");
    expect(deletes).toBe(1);
  });
});
