import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { chooseOther } from "./helpers/needs-review";
import {
  createCategory,
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1141: public/labels-editor-controller.js drives every label editor, with no inline handlers,
// and binds once however often the page swaps in.

async function seedRow(page: Page): Promise<string> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-LEC-${stamp}`;
  const description = `E2E-LabelsCtl-${stamp}`;
  await createCategory(page, category);
  await createTransaction(page, { date: `${getCurrentMonth()}-05`, description, amount: -9, category });
  return description;
}

test.describe("Labels editor - controller lifecycle (#1141)", () => {
  test("label editors have no inline handlers", async ({ page }) => {
    await seedRow(page);
    await page.goto("/api/transactions");
    const inline = await page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-labels-editor], [data-testid='transaction-labels']"))
        .flatMap((root) => [root, ...Array.from(root.querySelectorAll("*"))])
        .filter((el) => Array.from(el.attributes).some((attr) => attr.name.startsWith("on"))).length,
    );
    expect(inline).toBe(0);
  });

  test("after htmx swaps, Enter adds one chip, × removes it, and Save sends once", async ({ page }) => {
    const description = await seedRow(page);
    await page.goto("/api/transactions");
    for (let swap = 0; swap < 2; swap++) {
      await withHtmxSwap(page, () => page.getByTestId("nav-item-days").first().click());
      await withHtmxSwap(page, () => page.getByTestId("nav-item-transactions").first().click());
    }
    const row = page.getByTestId("txn-row").filter({ hasText: description });
    await chooseOther(row, "Edit labels");
    const input = row.getByLabel("Labels", { exact: true });
    await input.fill("swap-check");
    await input.press("Enter");
    await expect(row.getByRole("button", { name: "Remove label swap-check" })).toHaveCount(1);
    await row.getByRole("button", { name: "Remove label swap-check" }).click();
    await expect(row.getByRole("button", { name: "Remove label swap-check" })).toHaveCount(0);
    await expect(input).toBeFocused();

    await input.fill("kept");
    await input.press("Enter");
    const puts: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/labels") && r.method() === "PUT") puts.push(r.url());
    });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/labels") && r.request().method() === "PUT"),
      row.getByTestId("transaction-labels-save").click(),
    ]);
    await expect(row.getByTestId("transaction-labels-chips").locator(".label-chip")).toHaveText(["kept"]);
    expect(puts).toHaveLength(1);
  });

  test("the forecast form's field suggests the household's labels", async ({ page }) => {
    const description = await seedRow(page);
    await page.goto("/api/transactions");
    const row = page.getByTestId("txn-row").filter({ hasText: description });
    await chooseOther(row, "Edit labels");
    await row.getByLabel("Labels", { exact: true }).fill("rental-oak-st");
    await row.getByLabel("Labels", { exact: true }).press("Enter");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/labels") && r.request().method() === "PUT"),
      row.getByTestId("transaction-labels-save").click(),
    ]);

    await chooseOther(row, "Create plan item");
    const modal = page.getByTestId("forecast-modal");
    await expect(modal).toHaveClass(/active/);
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/labels")),
      modal.getByLabel("Labels", { exact: true }).focus(),
    ]);
    await expect(page.locator("#label-suggestions option")).toHaveCount(1);
    await expect(page.locator("#label-suggestions option")).toHaveAttribute("value", "rental-oak-st");
  });
});
