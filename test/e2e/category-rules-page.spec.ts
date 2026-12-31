import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { categoryIdByName, createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";

/**
 * #2479: a rule lives on the category it files into. Its row says the rule, the With rules chip lists them,
 * and Add a rule and a rule's pencil open under the row with the evidence before Save
 * (docs/CATEGORY_RULES_SPEC.md › Rules on Categories).
 */

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const MONTH = getCurrentMonth();

async function seed(page: Page, label: string) {
  const stamp = `${label}-${Date.now()}`;
  await createCategory(page, "Uncategorized");
  const expense = await categoryIdByName(page, "Expense");
  const from = `Bistro ${stamp}`;
  const to = `Diner ${stamp}`;
  const pattern = `CORNER ${stamp}`;
  await createCategory(page, from, expense);
  await createCategory(page, to, expense);
  await createTransaction(page, { date: `${MONTH}-01`, description: `${pattern} #1`, amount: -10 });
  await createTransaction(page, { date: `${MONTH}-02`, description: `${pattern} #2`, amount: -20 });
  return { stamp, from, to, pattern };
}

async function saveRule(page: Page, pattern: string, category: string) {
  const saved = await page.request.post("/api/category-rules", { data: { pattern, categoryId: await categoryIdByName(page, category) } });
  expect(saved.ok()).toBeTruthy();
}

const lineNamed = (page: Page, name: string) => page.locator(`[data-category-name="${name}"]`).first();

async function openCategory(page: Page, name: string, show = "all") {
  await page.goto(`/api/categories?show=${show}&q=${encodeURIComponent(name)}`);
  const row = lineNamed(page, name);
  const group = page.getByTestId("category-group").filter({ has: row });
  if ((await group.getAttribute("open")) === null) await group.locator("summary").click();
  return row;
}

async function addRuleFromMenu(page: Page, name: string) {
  const row = lineNamed(page, name);
  await row.getByRole("button", { name: `Other actions for ${name}` }).click();
  await row.getByRole("menuitem", { name: "Add a rule" }).click();
  const editor = row.getByTestId("category-picker");
  await expect(editor).toBeVisible();
  return editor;
}

test.describe("Rules on Categories (#2479)", () => {
  test.use({ viewport: DESKTOP });

  test("a category's row says its rule, and With rules lists it with a count", async ({ page }) => {
    const { from, pattern } = await seed(page, "line");
    await saveRule(page, pattern, from);

    await page.goto("/api/categories");
    const chip = page.getByTestId("categories-show").getByRole("button", { name: /With rules/ });
    await expect(chip).toHaveText(/With rules \d+/);
    await Promise.all([page.waitForResponse((r) => r.url().includes("show=with-rules")), chip.click()]);
    await expect(chip).toHaveAttribute("aria-pressed", "true");

    const row = lineNamed(page, from);
    await expect(row.getByTestId("category-rule-line")).toHaveText(`Rule: contains ${pattern}✏️`);
    await expect(page.locator(`[data-testid="category-row"]`).filter({ hasNot: page.getByTestId("category-rule-line") })).toHaveCount(0);
  });

  test("search finds a category by its rule's pattern", async ({ page }) => {
    const { from, pattern } = await seed(page, "find");
    await saveRule(page, pattern, from);

    await page.goto(`/api/categories?show=all&q=${encodeURIComponent(pattern.toLowerCase())}`);

    await expect(page.getByTestId("category-row")).toHaveCount(1);
    await expect(lineNamed(page, from)).toBeVisible();
  });

  test("Add a rule opens under the row, says what it matches and from where before Save, and Undo takes it back", async ({ page }) => {
    const { from, pattern } = await seed(page, "add");
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    await openCategory(page, from);
    let counts = 0;
    page.on("request", (r) => {
      if (r.url().includes("/api/category-rules/evidence")) counts += 1;
    });

    const editor = await addRuleFromMenu(page, from);
    await expect(editor.getByTestId("category-rule-pattern")).toBeFocused();
    await expect(editor.getByTestId("category-rule-files-into")).toHaveText(new RegExp(`^Files into ${from}`));
    await expect(editor.getByTestId("category-rule-evidence")).toHaveText("Type what the charges' descriptions contain.");

    await editor.getByTestId("category-rule-pattern").fill(pattern);
    await expect(editor.getByTestId("category-rule-evidence")).toContainText(
      `Matches 2 charges now: ${pattern} #1 and ${pattern} #2`,
    );
    await expect(editor.getByTestId("category-rule-evidence")).toContainText("Save moves 2 here: 2 from Uncategorized.");
    expect(counts).toBe(1);

    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/category-rules") && r.request().method() === "POST"),
      editor.getByTestId("category-picker-save").click(),
    ]);
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Rule saved. 2 changed.");
    await expect(notice).toBeInViewport();
    await expect(lineNamed(page, from).getByTestId("category-rule-line")).toContainText(pattern);
    await expect(lineNamed(page, from).getByTestId("category-charges")).toHaveText(/^2 charges/);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/undo")),
      notice.getByRole("button", { name: "Undo" }).click(),
    ]);
    await expect(lineNamed(page, from).getByTestId("category-rule-line")).toHaveCount(0);
  });

  test("a saved rule's notice says the budget line and Set a budget opens the budget dialog", async ({ page }) => {
    const { from, pattern } = await seed(page, "budget");
    await openCategory(page, from);
    const editor = await addRuleFromMenu(page, from);
    await editor.getByTestId("category-rule-pattern").fill(pattern);
    await editor.getByTestId("category-picker-save").click();

    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText(`${from} has no budget, so these 2 still need review.`);
    await notice.getByRole("button", { name: "Set a budget" }).click();
    await expect(page.getByTestId("category-budget-modal")).toBeVisible();
  });

  test("a duplicate pattern stays inline, with the pattern kept", async ({ page }) => {
    const { from, to, pattern } = await seed(page, "dup");
    await saveRule(page, pattern, to);
    await openCategory(page, from);

    const editor = await addRuleFromMenu(page, from);
    await editor.getByTestId("category-rule-pattern").fill(pattern.toLowerCase());
    await editor.getByTestId("category-picker-save").click();

    await expect(editor.getByTestId("category-picker-error")).toHaveText(`Not saved: A rule for "${pattern.toLowerCase()}" already exists`);
    await expect(editor.getByTestId("category-rule-pattern")).toHaveValue(pattern.toLowerCase());
  });

  test("a rule's pencil edits it in place; a new category asks to move its charges, and Undo restores both", async ({ page }) => {
    const { from, to, pattern } = await seed(page, "move");
    await saveRule(page, pattern, from);
    await openCategory(page, from);
    const row = lineNamed(page, from);

    await row.getByRole("button", { name: `Change the rule for ${pattern}` }).click();
    const editor = row.getByTestId("category-picker");
    await expect(editor.getByTestId("category-rule-pattern")).toHaveValue(pattern);
    await expect(editor.getByTestId("category-rule-evidence")).toContainText(`All 2 are already ${from}, so nothing moves.`);

    await editor.getByTestId("category-rule-category").selectOption({ label: to });
    await expect(editor.getByTestId("category-rule-evidence")).toContainText(`Save moves 2 here: 2 from ${from}.`);
    await editor.getByTestId("category-picker-save").click();
    await expect(editor.getByTestId("category-rule-move-question")).toHaveText(`Change 2 charges from ${from} to ${to}?`);
    await expect(editor.getByTestId("category-rule-move-yes")).toBeFocused();

    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "PATCH"),
      editor.getByRole("button", { name: "Change them" }).click(),
    ]);
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Rule updated. 2 changed.");
    await page.goto(`/api/categories?show=with-rules&q=${encodeURIComponent(pattern)}`);
    await expect(lineNamed(page, to).getByTestId("category-rule-line")).toContainText(pattern);
    await expect(lineNamed(page, to).getByTestId("category-charges")).toHaveText(/^2 charges/);
  });

  test("Undo after an edit puts the rule and its charges back", async ({ page }) => {
    const { from, to, pattern } = await seed(page, "undo-edit");
    await saveRule(page, pattern, from);
    await openCategory(page, from);
    const row = lineNamed(page, from);
    await row.getByRole("button", { name: `Change the rule for ${pattern}` }).click();
    const editor = row.getByTestId("category-picker");
    await editor.getByTestId("category-rule-category").selectOption({ label: to });
    await editor.getByTestId("category-picker-save").click();
    await editor.getByRole("button", { name: "Change them" }).click();

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/undo")),
      page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click(),
    ]);

    await page.goto(`/api/categories?show=with-rules&q=${encodeURIComponent(pattern)}`);
    await expect(lineNamed(page, from).getByTestId("category-rule-line")).toContainText(pattern);
  });

  test("Enter in the Files into search picks the category and shows its evidence, without saving", async ({ page }) => {
    const { from, to, pattern } = await seed(page, "pick");
    await saveRule(page, pattern, from);
    await openCategory(page, from);
    const row = lineNamed(page, from);
    await row.getByRole("button", { name: `Change the rule for ${pattern}` }).click();
    const editor = row.getByTestId("category-picker");
    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH") patches += 1;
    });

    const search = editor.getByTestId("select-search-input");
    await search.fill(to);
    await search.press("Enter");

    await expect(editor.getByTestId("category-rule-evidence")).toContainText(`Save moves 2 here: 2 from ${from}.`);
    await expect(editor).toBeVisible();
    await expect(editor.getByTestId("category-rule-move")).toBeHidden();
    expect(patches).toBe(0);
  });

  test("Only new imports changes the rule and leaves its charges", async ({ page }) => {
    const { from, to, pattern } = await seed(page, "keep");
    await saveRule(page, pattern, from);
    await openCategory(page, from);
    const row = lineNamed(page, from);
    await row.getByRole("button", { name: `Change the rule for ${pattern}` }).click();
    const editor = row.getByTestId("category-picker");
    await editor.getByTestId("category-rule-category").selectOption({ label: to });
    await editor.getByTestId("category-picker-save").click();
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "PATCH"),
      editor.getByRole("button", { name: "Only new imports" }).click(),
    ]);

    await expect(page.getByTestId("undo-notice")).toContainText("Rule updated.");
    await page.goto(`/api/categories?show=all&q=${encodeURIComponent(pattern)}`);
    await expect(lineNamed(page, to).getByTestId("category-charges")).toHaveText("No charges yet");
  });

  test("a second Enter while an edit saves sends one update, so Undo still restores the original rule", async ({ page }) => {
    const { from, pattern } = await seed(page, "twice");
    await saveRule(page, pattern, from);
    await openCategory(page, from);
    const row = lineNamed(page, from);
    await row.getByRole("button", { name: `Change the rule for ${pattern}` }).click();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/move-count**", async (route) => {
      await held;
      await route.continue();
    });
    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH") patches += 1;
    });

    const field = row.getByTestId("category-rule-pattern");
    await field.fill(`${pattern} X`);
    await field.press("Enter");
    await field.press("Enter");
    release();

    await expect(page.getByTestId("undo-notice")).toContainText("Rule updated.");
    expect(patches).toBe(1);
  });

  test("Remove rule acts at once with Undo, and charges keep their category", async ({ page }) => {
    const { from, pattern } = await seed(page, "remove");
    await saveRule(page, pattern, from);
    await openCategory(page, from);
    const row = lineNamed(page, from);
    await row.getByRole("button", { name: `Change the rule for ${pattern}` }).click();

    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "DELETE"),
      row.getByTestId("category-rule-remove").click(),
    ]);
    const notice = page.getByTestId("undo-notice");
    await expect(notice).toContainText("Rule removed. 2 charges keep their category.");
    await expect(lineNamed(page, from).getByTestId("category-rule-line")).toHaveCount(0);
    await expect(lineNamed(page, from).getByTestId("category-charges")).toHaveText(/^2 charges/);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/restore")),
      notice.getByRole("button", { name: "Undo" }).click(),
    ]);
    await expect(lineNamed(page, from).getByTestId("category-rule-line")).toContainText(pattern);
  });

  test("Escape closes the rule editor back onto the row's ⋯", async ({ page }) => {
    const { from } = await seed(page, "escape");
    await openCategory(page, from);
    const editor = await addRuleFromMenu(page, from);
    await editor.getByTestId("category-rule-pattern").fill("anything");

    await page.keyboard.press("Escape");

    await expect(editor).toHaveCount(0);
    await expect(lineNamed(page, from).getByRole("button", { name: `Other actions for ${from}` })).toBeFocused();
  });

  test("the old Category rules address lands on With rules, filtered by ?categoryId=, and Setup has no link to it", async ({ page }) => {
    const { from, pattern } = await seed(page, "redirect");
    await saveRule(page, pattern, from);

    await page.goto("/api/category-rules");
    await expect(page).toHaveURL(/\/api\/categories\?show=with-rules$/);
    await expect(page.getByTestId("categories-show").getByRole("button", { name: /With rules/ })).toHaveAttribute("aria-pressed", "true");

    await page.goto(`/api/category-rules?categoryId=${await categoryIdByName(page, from)}`);
    await expect(page.getByTestId("category-row")).toHaveCount(1);
    await expect(lineNamed(page, from)).toBeVisible();

    await page.goto("/api/setup");
    await expect(page.getByTestId("setup-link-category-rules")).toHaveCount(0);
    await expect(page.locator('a[href="/api/category-rules"]')).toHaveCount(0);
  });
});

test.describe("Rules on Categories at 390 px (#2479, #2458)", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("the rule line and the open editor fit the screen, with thumb-sized controls", async ({ page }) => {
    const { from, pattern } = await seed(page, "phone");
    await saveRule(page, `${pattern} NEIGHBORHOODGROCERWITHAVERYLONGNAME`, from);
    await saveRule(page, pattern, from);
    const row = await openCategory(page, from);

    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);
    for (const line of await row.getByTestId("category-rule-line").all()) {
      const box = (await line.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
    }

    await row.getByRole("button", { name: `Change the rule for ${pattern}`, exact: true }).click();
    const editor = row.getByTestId("category-picker");
    await expect(editor.getByTestId("category-rule-evidence")).toContainText("Matches 2 charges now");
    expect(await overflow()).toBeLessThanOrEqual(0);
    for (const testId of ["category-picker-save", "category-picker-cancel", "category-rule-remove", "category-rule-pattern"]) {
      const box = (await editor.getByTestId(testId).boundingBox())!;
      expect(box.x + box.width, testId).toBeLessThanOrEqual(PHONE.width);
      expect(box.height, testId).toBeGreaterThanOrEqual(44);
    }
  });
});
