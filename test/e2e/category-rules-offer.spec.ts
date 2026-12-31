import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth } from "./helpers/test-data";
import { responseHandled } from "./helpers/network";

/**
 * #538: after a hand edit on the Transactions page, offer to always categorize
 * the description (docs/CATEGORY_RULES_SPEC.md › The offer).
 */

test.describe("Transactions - Always categorize offer", () => {
  const MONTH = getCurrentMonth();

  async function seed(page: Page, label: string, rows: number) {
    const stamp = `${label}-${Date.now()}`;
    const category = `E2E-RULE-${stamp}`;
    const description = `VONS ${stamp}`;
    await createCategory(page, category);
    await createCategory(page, "Uncategorized");
    for (let day = 1; day <= rows; day++) {
      await createTransaction(page, {
        date: `${MONTH}-0${day}`,
        description,
        amount: -10 * day,
      });
    }
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    await openTransactions(page, description);
    return { category, description };
  }

  async function openTransactions(page: Page, description: string) {
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}&sortBy=date&sortOrder=ASC`);
    await page.waitForLoadState("networkidle");
  }

  const rows = (page: Page) => page.getByTestId("txn-row");

  async function changeCategory(page: Page, rowIndex: number, category: string) {
    const row = rows(page).nth(rowIndex);
    await row.locator('[data-testid="transaction-category-button"]').click();
    await row.locator('[data-testid="txn-row-select"]').selectOption(category);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.locator('[data-testid="txn-row-save"]').click(),
    ]);
  }

  // #771: the offer says where the category counts in the ratio, assumed until the user confirms it.
  test("says which bucket the category counts toward, marked assumed", async ({ page }) => {
    const { category } = await seed(page, "bucket", 3);

    await changeCategory(page, 0, category);

    const phrase = page.getByTestId("rule-offer-bucket");
    await expect(phrase).toHaveText(new RegExp(`^${category} counts toward (Needs|Wants|Savings) assumed$`));
    await expect(phrase.getByTestId("category-bucket-assumed")).toBeVisible();
    await expect(page.getByTestId("rule-offer-count")).toContainText("2 other transactions will change");
  });

  test("offers the rule with the count, and Always do this changes the others", async ({ page }) => {
    const { category, description } = await seed(page, "always", 3);

    await changeCategory(page, 0, category);

    const bar = page.getByTestId("rule-offer-bar");
    await expect(bar).toContainText(`Always categorize “${description}” as ${category}?`);
    await expect(page.getByTestId("rule-offer-count")).toHaveText("2 other transactions will change.");
    await expect(bar).toHaveAttribute("role", "region");
    await expect(bar).toHaveAttribute("aria-live", "polite");
    await expect(page.getByTestId("rule-offer-always")).not.toBeFocused();

    await page.getByTestId("rule-offer-always").click();

    await expect(page.getByTestId("rule-notice")).toContainText("Rule saved. 2 changed.");
    await expect(bar).toHaveCount(0);
    await expect(rows(page).locator('[data-fact="category"] .txn-row-value', { hasText: category })).toHaveCount(3);
    await expect(rows(page).nth(0).getByTestId("rule-badge")).toHaveCount(0);
    await expect(rows(page).nth(1).getByTestId("rule-badge")).toHaveText("Rule");
    await expect(rows(page).nth(2).getByTestId("rule-badge")).toHaveText("Rule");
  });

  test("Undo puts the rows back and removes the rule, with no confirm", async ({ page }) => {
    const { category, description } = await seed(page, "undo", 2);
    await changeCategory(page, 0, category);
    await page.getByTestId("rule-offer-always").click();
    await expect(page.getByTestId("rule-notice")).toContainText("Rule saved. 1 changed.");

    await page.getByTestId("rule-notice-undo").click();

    await expect(page.getByTestId("rule-notice")).toHaveText("Rule undone. 1 back to Uncategorized.");
    await expect(page.getByTestId("rule-badge")).toHaveCount(0);
    await expect(rows(page).nth(1).locator('[data-fact="category"] .txn-row-value')).toHaveText("Uncategorized");

    // The rule is gone, so the same edit offers it again.
    await openTransactions(page, description);
    await changeCategory(page, 1, category);
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();
  });

  test("asks about future transactions when nothing else matches", async ({ page }) => {
    const { category, description } = await seed(page, "future", 1);

    await changeCategory(page, 0, category);

    await expect(page.getByTestId("rule-offer-bar")).toContainText(
      `Always categorize future “${description}” as ${category}?`,
    );
    await expect(page.getByTestId("rule-offer-count")).toHaveCount(0);
  });

  test("Just this one dismisses the offer and stores no rule", async ({ page }) => {
    const { category, description } = await seed(page, "once", 2);
    await changeCategory(page, 0, category);

    await page.getByTestId("rule-offer-once").click();

    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
    await expect(rows(page).nth(1).locator('[data-fact="category"] .txn-row-value')).toHaveText("Uncategorized");
    await openTransactions(page, description);
    await changeCategory(page, 1, category);
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();
  });

  test("Escape with focus in the bar dismisses it", async ({ page }) => {
    const { category } = await seed(page, "escape", 2);
    await changeCategory(page, 0, category);

    await page.getByTestId("rule-offer-once").focus();
    await page.keyboard.press("Escape");

    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test("changing another row's category dismisses the offer", async ({ page }) => {
    const { category } = await seed(page, "another", 2);
    await changeCategory(page, 0, category);
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();

    await changeCategory(page, 1, "Uncategorized");

    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test("a failed save shows the error in the bar and keeps the single change", async ({ page }) => {
    const { category } = await seed(page, "error", 2);
    await changeCategory(page, 0, category);
    await page.route("**/api/category-rules", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ success: false, error: { message: "disk full" } }),
      }),
    );

    await page.getByTestId("rule-offer-always").click();

    await expect(page.getByTestId("rule-offer-error")).toHaveText("Couldn't save the rule: disk full");
    await expect(page.getByTestId("rule-offer-error")).toHaveClass(/alert-error/);
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();
    await expect(rows(page).nth(0).locator('[data-fact="category"] .txn-row-value')).toHaveText(category);
  });

  test("editing a rule-set row by hand clears its Rule badge", async ({ page }) => {
    const { category, description } = await seed(page, "badge", 2);
    await changeCategory(page, 0, category);
    await page.getByTestId("rule-offer-always").click();
    await expect(rows(page).nth(1).getByTestId("rule-badge")).toBeVisible();

    await changeCategory(page, 1, category);

    await expect(rows(page).nth(1).getByTestId("rule-badge")).toHaveCount(0);
    await openTransactions(page, description);
    await expect(page.getByTestId("rule-badge")).toHaveCount(0);
  });

  test("no offer when the category is Uncategorized", async ({ page }) => {
    await seed(page, "uncategorized", 2);

    await changeCategory(page, 0, "Uncategorized");

    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test.describe("editable pattern (#767)", () => {
    const PREVIEW = "**/api/category-rules/preview**";
    const isPreview = (url: string) => url.includes("/api/category-rules/preview");

    async function seedVariants(page: Page, label: string) {
      const base = `VONS-${label}-${Date.now()}`;
      const category = `E2E-RULE-${base}`;
      const descriptions = [
        `${base} #2103 05/12`,
        `${base} #2103 05/19`,
        `${base} #2104 05/20`,
        `${base} EXPRESS`,
      ];
      await createCategory(page, category);
      await createCategory(page, "Uncategorized");
      for (const [index, description] of descriptions.entries()) {
        await createTransaction(page, { date: `${MONTH}-0${index + 1}`, description, amount: -10 });
      }
      await openTransactions(page, base);
      return { base, category, descriptions };
    }

    const field = (page: Page) => page.getByTestId("rule-offer-pattern");

    test("prefills the trimmed suggestion; editing updates the count and examples; Use full description restores", async ({ page }) => {
      const { base, category, descriptions } = await seedVariants(page, "edit");

      await changeCategory(page, 0, category);

      await expect(field(page)).toHaveValue(base);
      await expect(page.getByTestId("rule-offer-count")).toHaveText("3 other transactions will change.");
      await expect(page.getByTestId("rule-offer-examples")).toContainText(`“${descriptions[1]}”`);

      await Promise.all([
        page.waitForResponse((r) => isPreview(r.url())),
        field(page).fill(`${base} #2103`),
      ]);
      await expect(page.getByTestId("rule-offer-count")).toHaveText("1 other transaction will change.");
      await expect(page.getByTestId("rule-offer-examples")).toHaveText(`Also matches “${descriptions[1]}”.`);

      await Promise.all([
        page.waitForResponse((r) => isPreview(r.url())),
        page.getByTestId("rule-offer-pattern-full").click(),
      ]);
      await expect(field(page)).toHaveValue(descriptions[0]);
      await expect(page.getByTestId("rule-offer-count")).toHaveCount(0);
      await expect(page.getByTestId("rule-offer-bar")).toContainText(
        `Always categorize future “${descriptions[0]}” as ${category}?`,
      );
    });

    test("Always do this saves the pattern in the field, the rows move, and Undo puts them back", async ({ page }) => {
      const { base, category } = await seedVariants(page, "save");
      await changeCategory(page, 0, category);
      await expect(page.getByTestId("rule-offer-count")).toHaveText("3 other transactions will change.");

      await page.getByTestId("rule-offer-always").click();

      await expect(page.getByTestId("rule-notice")).toContainText("Rule saved. 3 changed.");
      await expect(rows(page).locator('[data-fact="category"] .txn-row-value', { hasText: category })).toHaveCount(4);
      await openTransactions(page, base);
      await expect(rows(page).locator('[data-fact="category"] .txn-row-value', { hasText: category })).toHaveCount(4);

      await page.goto(`/api/categories?show=with-rules&q=${encodeURIComponent(base)}`);
      await expect(page.getByTestId("category-rule-line").filter({ hasText: base })).toHaveCount(1);
    });

    test("Undo after saving a trimmed rule restores the rows", async ({ page }) => {
      const { category } = await seedVariants(page, "undo");
      await changeCategory(page, 0, category);
      await page.getByTestId("rule-offer-always").click();
      await expect(page.getByTestId("rule-notice")).toContainText("Rule saved. 3 changed.");

      await page.getByTestId("rule-notice-undo").click();

      await expect(page.getByTestId("rule-notice")).toHaveText("Rule undone. 3 back to Uncategorized.");
      await expect(rows(page).locator('[data-fact="category"] .txn-row-value', { hasText: category })).toHaveCount(1);
    });

    test("an empty pattern disables Always do this with a reason and sends no request", async ({ page }) => {
      const { category } = await seedVariants(page, "empty");
      await changeCategory(page, 0, category);
      const previews: string[] = [];
      page.on("request", (request) => {
        if (isPreview(request.url())) previews.push(request.url());
      });

      // A fake clock fires any debounced preview on demand instead of after a real wait.
      await page.clock.install();
      await field(page).fill("   ");

      await expect(page.getByTestId("rule-offer-always")).toBeDisabled();
      await expect(page.getByTestId("rule-offer-disabled-reason")).toHaveText("Enter text to match.");
      await page.clock.runFor(1000);

      await field(page).fill("VONS");
      await Promise.all([page.waitForResponse((r) => isPreview(r.url())), page.clock.runFor(1000)]);
      expect(previews).toHaveLength(1);
      expect(previews[0]).toContain("VONS");
      await expect(page.getByTestId("rule-offer-always")).toBeEnabled();
      await expect(page.getByTestId("rule-offer-disabled-reason")).toHaveCount(0);
    });

    test("a pattern that misses the edited row disables Always do this with a reason", async ({ page }) => {
      const { category } = await seedVariants(page, "miss");
      await changeCategory(page, 0, category);

      await Promise.all([
        page.waitForResponse((r) => isPreview(r.url())),
        field(page).fill("EXPRESS"),
      ]);

      await expect(page.getByTestId("rule-offer-always")).toBeDisabled();
      await expect(page.getByTestId("rule-offer-disabled-reason")).toHaveText(
        "This pattern doesn't match this transaction.",
      );
    });

    test("a stale slow preview does not overwrite a newer one", async ({ page }) => {
      const { base, category } = await seedVariants(page, "stale");
      await changeCategory(page, 0, category);
      const slow = encodeURIComponent("#2103");
      await page.route(PREVIEW, async (route) => {
        if (route.request().url().includes(slow)) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
        await route.continue();
      });
      const slowSent = page.waitForRequest((r) => r.url().includes(slow));
      const slowDone = page.waitForResponse((r) => r.url().includes(slow));

      await field(page).fill(`${base} #2103`);
      await slowSent;
      await Promise.all([
        page.waitForResponse((r) => isPreview(r.url()) && !r.url().includes(slow)),
        field(page).fill(base),
      ]);
      await expect(page.getByTestId("rule-offer-count")).toHaveText("3 other transactions will change.");

      await responseHandled(page, slowDone);
      await expect(page.getByTestId("rule-offer-count")).toHaveText("3 other transactions will change.");
    });

    test.describe("phone width", () => {
      test.use({ viewport: { width: 390, height: 800 } });

      test("the field is full width and the bar stays above the bottom nav", async ({ page }) => {
        const { category } = await seedVariants(page, "phone");

        await changeCategory(page, 0, category);

        const bar = await page.getByTestId("rule-offer-bar").boundingBox();
        const input = await field(page).boundingBox();
        const nav = await page.locator(".nav-bottom-bar").boundingBox();
        expect(input!.width).toBeGreaterThan(bar!.width - 50);
        expect(bar!.y + bar!.height).toBeLessThanOrEqual(nav!.y);
        await expect(page.getByTestId("rule-offer-always")).toBeVisible();
      });
    });
  });

  test.describe("phone width", () => {
    test.use({ viewport: { width: 390, height: 800 } });

    test("the bar stacks and pins at the bottom, above the bottom nav", async ({ page }) => {
      const { category } = await seed(page, "phone", 2);

      await changeCategory(page, 0, category);

      const bar = await page.getByTestId("rule-offer-bar").boundingBox();
      const nav = await page.locator(".nav-bottom-bar").boundingBox();
      const always = await page.getByTestId("rule-offer-always").boundingBox();
      const once = await page.getByTestId("rule-offer-once").boundingBox();
      expect(bar!.y + bar!.height).toBeLessThanOrEqual(nav!.y);
      expect(bar!.y + bar!.height).toBeGreaterThan(nav!.y - 40);
      expect(once!.y).toBeGreaterThan(always!.y);
      expect(always!.width).toBeGreaterThan(bar!.width - 60);
    });
  });
});

/**
 * #772: hand-editing a row a rule categorized offers to change the rule,
 * not to add a second one (docs/CATEGORY_RULES_SPEC.md › The offer).
 */
test.describe("Transactions - Change your rule offer (#772)", () => {
  const MONTH = getCurrentMonth();

  async function openTransactions(page: Page, description: string) {
    await page.goto(`/api/transactions?description=${encodeURIComponent(description)}&sortBy=date&sortOrder=ASC`);
    await page.waitForLoadState("networkidle");
  }

  // Rows first, then the rule: its create-and-apply files them, so the rule set them.
  async function seedWithRule(page: Page, label: string, rowCount: number) {
    const stamp = `772-${label}-${Date.now()}`;
    const pattern = `VONS ${stamp}`;
    const ruleCategory = `E2E-772-A-${stamp}`;
    const targetCategory = `E2E-772-B-${stamp}`;
    await createCategory(page, ruleCategory);
    await createCategory(page, targetCategory);
    await createCategory(page, "Uncategorized");
    for (let day = 1; day <= rowCount; day++) {
      await createTransaction(page, {
        date: `${MONTH}-0${day}`,
        description: pattern,
        amount: -10 * day,
      });
    }
    const categories = await (await page.request.get("/api/categories/list")).json();
    const ruleCategoryId = (categories.data || categories).find(
      (c: { name: string }) => c.name === ruleCategory,
    )!.id;
    const created = await page.request.post("/api/category-rules", {
      data: { pattern, categoryId: ruleCategoryId },
    });
    if (!created.ok()) throw new Error(`Failed to create the rule: ${await created.text()}`);
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    await openTransactions(page, pattern);
    return { pattern, ruleCategory, targetCategory };
  }

  const rows = (page: Page) => page.getByTestId("txn-row");

  async function handEdit(page: Page, row: Locator, category: string) {
    await row.locator('[data-testid="transaction-category-button"]').click();
    await row.locator('[data-testid="txn-row-select"]').selectOption(category);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.locator('[data-testid="txn-row-save"]').click(),
    ]);
  }

  test("Update rule changes the rule, moves its rows, and Undo restores both", async ({ page }) => {
    const { pattern, targetCategory } = await seedWithRule(page, "main", 3);

    await handEdit(page, rows(page).nth(0), targetCategory);

    const bar = page.getByTestId("rule-offer-bar");
    await expect(bar).toContainText(`Change your rule for “${pattern}” to ${targetCategory}?`);
    await expect(page.getByTestId("rule-offer-count")).toHaveText("2 transactions will change.");
    await expect(page.getByTestId("rule-offer-update")).toHaveText("Update rule");
    await expect(page.getByTestId("rule-offer-once")).toHaveText("Just this one");
    await expect(page.getByTestId("rule-offer-always")).toHaveCount(0);
    await expect(page.getByTestId("rule-offer-pattern")).toHaveCount(0);
    await expect(bar).toHaveAttribute("role", "region");
    await expect(bar).toHaveAttribute("aria-live", "polite");
    await expect(page.getByTestId("rule-offer-update")).not.toBeFocused();

    await page.getByTestId("rule-offer-update").click();

    await expect(page.getByTestId("rule-notice")).toContainText("Rule updated. 2 changed.");
    await expect(bar).toHaveCount(0);
    // The rule's rows followed; the hand edit stands and is the user's row, not the rule's.
    await expect(rows(page).nth(1).locator('[data-fact="category"] .txn-row-value')).toHaveText(targetCategory);
    await expect(rows(page).nth(1).getByTestId("rule-badge")).toHaveText("Rule");
    await expect(rows(page).nth(2).locator('[data-fact="category"] .txn-row-value')).toHaveText(targetCategory);
    await expect(rows(page).nth(2).getByTestId("rule-badge")).toHaveText("Rule");
    await expect(rows(page).nth(0).locator('[data-fact="category"] .txn-row-value')).toHaveText(targetCategory);
    await expect(rows(page).nth(0).getByTestId("rule-badge")).toHaveCount(0);

    await page.getByTestId("rule-notice-undo").click();

    await expect(page.getByTestId("rule-notice")).toHaveText("Rule undone. 2 back to Uncategorized.");
    await expect(rows(page).nth(1).locator('[data-fact="category"] .txn-row-value')).toHaveText("Uncategorized");
    await expect(rows(page).nth(1).getByTestId("rule-badge")).toHaveCount(0);
    await expect(rows(page).nth(2).locator('[data-fact="category"] .txn-row-value')).toHaveText("Uncategorized");
    // The hand edit outlives the undo: it is the user's choice, not the rule's.
    await expect(rows(page).nth(0).locator('[data-fact="category"] .txn-row-value')).toHaveText(targetCategory);
  });

  test("no bar when the picked category is the rule's", async ({ page }) => {
    const { ruleCategory } = await seedWithRule(page, "same", 2);

    await handEdit(page, rows(page).nth(0), ruleCategory);

    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test("no bar for an Uncategorized pick, even with a rule in place", async ({ page }) => {
    await seedWithRule(page, "uncat", 2);

    await handEdit(page, rows(page).nth(0), "Uncategorized");

    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test("a failed update shows the error in the bar and keeps rule and edit", async ({ page }) => {
    const { pattern, ruleCategory, targetCategory } = await seedWithRule(page, "fail", 2);
    await handEdit(page, rows(page).nth(0), targetCategory);
    await page.getByTestId("rule-offer-bar").waitFor();
    await page.route("**/api/category-rules/**", async (route) => {
      if (route.request().method() === "PATCH") {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ success: false, error: { message: "disk full" } }),
        });
      } else {
        await route.continue();
      }
    });

    await page.getByTestId("rule-offer-update").click();

    await expect(page.getByTestId("rule-offer-error")).toHaveText(
      "Couldn't update the rule: disk full",
    );
    await expect(page.getByTestId("rule-offer-error")).toHaveClass(/alert-error/);
    await expect(page.getByTestId("rule-offer-bar")).toBeVisible();
    await expect(rows(page).nth(0).locator('[data-fact="category"] .txn-row-value')).toHaveText(targetCategory);
    // The rule is untouched.
    await openTransactions(page, pattern);
    await expect(rows(page).nth(1).locator('[data-fact="category"] .txn-row-value')).toHaveText(ruleCategory);
    await expect(rows(page).nth(1).getByTestId("rule-badge")).toHaveText("Rule");
  });

  test("changing a second row's category replaces the bar", async ({ page }) => {
    const stamp = `772-rep-${Date.now()}`;
    const [descA, descB] = [`VONS ${stamp}-a`, `VONS ${stamp}-b`];
    const ruleCategory = `E2E-772-RC-${stamp}`;
    const targetCategory = `E2E-772-TC-${stamp}`;
    await createCategory(page, ruleCategory);
    await createCategory(page, targetCategory);
    await createCategory(page, "Uncategorized");
    for (const [day, description] of [
      ["01", descA],
      ["02", descA],
      ["03", descB],
      ["04", descB],
    ]) {
      await createTransaction(page, { date: `${MONTH}-${day}`, description, amount: -10 });
    }
    const categories = await (await page.request.get("/api/categories/list")).json();
    const ruleCategoryId = (categories.data || categories).find(
      (c: { name: string }) => c.name === ruleCategory,
    )!.id;
    for (const pattern of [descA, descB]) {
      await page.request.post("/api/category-rules", {
        data: { pattern, categoryId: ruleCategoryId },
      });
    }
    // One filter shows both descriptions, so the first bar must be replaced, not stacked.
    await openTransactions(page, `VONS ${stamp}`);

    await handEdit(page, rows(page).filter({ hasText: descA }).first(), targetCategory);
    const bar = page.getByTestId("rule-offer-bar");
    await expect(bar).toContainText(`Change your rule for “${descA}” to ${targetCategory}?`);

    await handEdit(page, rows(page).filter({ hasText: descB }).first(), targetCategory);

    await expect(bar).toContainText(`Change your rule for “${descB}” to ${targetCategory}?`);
    await expect(page.getByTestId("rule-offer-count")).toHaveText("1 transaction will change.");
  });

  test("a failed offer request shows nothing and the edit stands", async ({ page }) => {
    const { targetCategory } = await seedWithRule(page, "offer-fail", 2);
    await page.route("**/api/category-rules/offer**", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ success: false, error: { message: "boom" } }),
      }),
    );

    const row = rows(page).nth(0);
    await row.locator('[data-testid="transaction-category-button"]').click();
    await row.locator('[data-testid="txn-row-select"]').selectOption(targetCategory);
    const offerDone = page.waitForResponse((r) => r.url().includes("/api/category-rules/offer"));
    await row.locator('[data-testid="txn-row-save"]').click();
    await offerDone;

    await expect(rows(page).nth(0).locator('[data-fact="category"] .txn-row-value')).toHaveText(targetCategory);
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });

  test("Just this one and Escape dismiss the change bar without touching the rule", async ({ page }) => {
    const { ruleCategory, targetCategory } = await seedWithRule(page, "dismiss", 3);

    await handEdit(page, rows(page).nth(0), targetCategory);
    await page.getByTestId("rule-offer-once").click();
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
    await expect(rows(page).nth(1).locator('[data-fact="category"] .txn-row-value')).toHaveText(ruleCategory);

    await handEdit(page, rows(page).nth(1), targetCategory);
    await page.getByTestId("rule-offer-update").focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
    // The rule is untouched; the hand edit stands.
    await expect(rows(page).nth(2).locator('[data-fact="category"] .txn-row-value')).toHaveText(ruleCategory);
    await expect(rows(page).nth(1).locator('[data-fact="category"] .txn-row-value')).toHaveText(targetCategory);
  });

  test.describe("phone width", () => {
    test.use({ viewport: { width: 390, height: 800 } });

    test("the change bar stacks and pins at the bottom, above the bottom nav", async ({ page }) => {
      const { targetCategory } = await seedWithRule(page, "phone", 2);

      await handEdit(page, rows(page).nth(0), targetCategory);

      const bar = await page.getByTestId("rule-offer-bar").boundingBox();
      const nav = await page.locator(".nav-bottom-bar").boundingBox();
      const update = await page.getByTestId("rule-offer-update").boundingBox();
      const once = await page.getByTestId("rule-offer-once").boundingBox();
      expect(bar!.y + bar!.height).toBeLessThanOrEqual(nav!.y);
      expect(bar!.y + bar!.height).toBeGreaterThan(nav!.y - 40);
      expect(once!.y).toBeGreaterThan(update!.y);
      expect(update!.width).toBeGreaterThan(bar!.width - 60);
    });
  });
});

/**
 * #772 on Days > Needs Review: the offer follows the picker's save through
 * transaction:category-saved; Update rule and Undo reload through the picker's
 * own reload, which keeps the user's place.
 */
test.describe("Needs Review - Change your rule offer (#772)", () => {
  const MONTH = getCurrentMonth();

  async function seedWithRule(page: Page, label: string, rowCount: number) {
    const stamp = `772d-${label}-${Date.now()}`;
    const pattern = `VONS ${stamp}`;
    const ruleCategory = `E2E-772d-A-${stamp}`;
    const targetCategory = `E2E-772d-B-${stamp}`;
    await createCategory(page, ruleCategory);
    await createCategory(page, targetCategory);
    await createCategory(page, "Uncategorized");
    for (let day = 1; day <= rowCount; day++) {
      await createTransaction(page, {
        date: `${MONTH}-0${day}`,
        description: pattern,
        amount: -10 * day,
      });
    }
    const categories = await (await page.request.get("/api/categories/list")).json();
    const ruleCategoryId = (categories.data || categories).find(
      (c: { name: string }) => c.name === ruleCategory,
    )!.id;
    const created = await page.request.post("/api/category-rules", {
      data: { pattern, categoryId: ruleCategoryId },
    });
    if (!created.ok()) throw new Error(`Failed to create the rule: ${await created.text()}`);
    page.on("dialog", (dialog) => {
      throw new Error(`Unexpected dialog: ${dialog.message()}`);
    });
    return { pattern, ruleCategory, targetCategory };
  }

  test("Update rule and Undo work in place, reloading through the picker's path", async ({ page }) => {
    const { pattern, ruleCategory, targetCategory } = await seedWithRule(page, "days", 2);
    await page.goto("/days");
    await page.waitForLoadState("networkidle");

    const row = page
      .locator("#needs-review-section .unmatched-transaction-row", { hasText: pattern })
      .first();
    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-select").selectOption(targetCategory);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.getByTestId("txn-row-save").click(),
    ]);

    const bar = page.getByTestId("rule-offer-bar");
    await expect(bar).toContainText(`Change your rule for “${pattern}” to ${targetCategory}?`);
    await expect(page.getByTestId("rule-offer-count")).toHaveText("1 transaction will change.");

    await page.getByTestId("rule-offer-update").click();

    await expect(page.getByTestId("rule-notice")).toContainText("Rule updated. 1 changed.");
    // The picker's own reload re-rendered the section; the slot (and notice) survived it.
    // Both rows now sit in the target category: the rule's group is gone.
    await expect(page.locator("#needs-review-section")).toBeVisible();
    await expect(page.locator('#main [id="rule-offer-slot"]')).toHaveCount(1);
    await expect(page.locator("#needs-review-section")).toContainText(targetCategory);
    await expect(page.locator("#needs-review-section")).not.toContainText(ruleCategory);

    await page.getByTestId("rule-notice-undo").click();

    await expect(page.getByTestId("rule-notice")).toHaveText("Rule undone. 1 back to Uncategorized.");
    // The hand edit stands; the rule's row is back to the bank's value.
    await expect(page.locator("#needs-review-section")).toContainText(targetCategory);
    await expect(page.locator("#needs-review-section")).toContainText("Uncategorized");
  });

  test("no bar when the picker's pick is the rule's category", async ({ page }) => {
    const { pattern, ruleCategory } = await seedWithRule(page, "days-same", 2);
    await page.goto("/days");
    await page.waitForLoadState("networkidle");

    const row = page
      .locator("#needs-review-section .unmatched-transaction-row", { hasText: pattern })
      .first();
    await row.getByTestId("transaction-category-button").click();
    await row.getByTestId("txn-row-select").selectOption(ruleCategory);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/category-rules/offer")),
      row.getByTestId("txn-row-save").click(),
    ]);

    await expect(page.getByTestId("rule-offer-bar")).toHaveCount(0);
  });
});
