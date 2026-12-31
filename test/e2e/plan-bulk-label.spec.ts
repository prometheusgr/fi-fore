import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createCategory, createForecast, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2728: tick Plan items, add or remove one label for all of them, with Undo.

interface Seeded {
  stamp: string;
  names: string[];
  ids: number[];
}

async function seed(page: Page): Promise<Seeded> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-PLANBULK-${stamp}`;
  await createCategory(page, category);
  const month = getCurrentMonth();
  const names: string[] = [];
  const ids: number[] = [];
  for (const n of ["A", "B", "C", "D"]) {
    const name = `Plan ${n} ${stamp}`;
    const { id } = await createForecast(page, { category, amount: -30, frequency: "monthly", target_month: month, notes: name });
    names.push(name);
    ids.push(id);
  }
  return { stamp, names, ids };
}

const rowOf = (page: Page, name: string) => page.getByTestId("txn-row").filter({ hasText: name });
const bar = (page: Page) => page.getByTestId("txn-bulk-bar");
const labelsOf = async (page: Page, id: number): Promise<string[]> => {
  const res = await page.request.get(`/api/forecast/items/${id}/labels`);
  return (await res.json()).data.labels;
};
const apply = (page: Page, name: "Add label" | "Remove label") =>
  Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/labels/bulk") && r.request().method() === "POST" && !r.url().endsWith("/restore")),
    bar(page).getByRole("button", { name }).click(),
  ]);

test.describe("Plan items bulk label (#2728)", () => {
  test("tick plan items, add a label to all, Undo puts the labels back; Remove label takes it off", async ({ page }) => {
    const { names, ids } = await seed(page);
    await page.goto("/api/forecasts?show=not-seen");
    await expect(bar(page)).toBeHidden();

    await rowOf(page, names[0]).getByRole("checkbox", { name: `Select ${names[0]}` }).check();
    await rowOf(page, names[1]).getByRole("checkbox").check();
    await expect(page.getByTestId("txn-bulk-count")).toHaveText("2 selected");
    await expect(page.getByTestId("txn-select-matching")).toBeHidden();

    await page.getByTestId("txn-bulk-label").fill("tax-year");
    await apply(page, "Add label");
    await expect(page.getByTestId("undo-notice")).toContainText('Added "tax-year" to 2 plan items.');
    await expect(bar(page)).toBeHidden();
    expect(await labelsOf(page, ids[0])).toEqual(["tax-year"]);
    expect(await labelsOf(page, ids[1])).toEqual(["tax-year"]);
    expect(await labelsOf(page, ids[2])).toEqual([]);

    await withHtmxSwap(page, () => page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click());
    expect(await labelsOf(page, ids[0])).toEqual([]);
    expect(await labelsOf(page, ids[1])).toEqual([]);

    await rowOf(page, names[0]).getByRole("checkbox").check();
    await page.getByTestId("txn-bulk-label").fill("tax-year");
    await apply(page, "Add label");
    await expect(page.getByTestId("undo-notice")).toBeVisible();
    await rowOf(page, names[0]).getByRole("checkbox").check();
    await page.getByTestId("txn-bulk-label").fill("tax-year");
    await apply(page, "Remove label");
    await expect(page.getByTestId("undo-notice")).toContainText('Removed "tax-year" from 1 plan item.');
    expect(await labelsOf(page, ids[0])).toEqual([]);
  });

  test("select all ticks the shown lines, and a folded group's lines are left out", async ({ page }) => {
    const { names } = await seed(page);
    await page.goto("/api/forecasts");
    const all = page.getByLabel("Select all shown");
    const group = page.getByTestId("plan-group").filter({ hasText: names[0] });
    await group.locator("summary").click();
    await expect(group).toHaveAttribute("open", "");
    await all.check();
    const open = await page.locator("details[open] [data-action='txn-select-row']").count();
    await expect(page.getByTestId("txn-bulk-count")).toHaveText(`${open} selected`);
    await group.locator("summary").click();
    await expect(bar(page)).toBeHidden();
    await expect(page.locator(".txn-row.is-selected")).toHaveCount(0);
  });

  test("shift-click ticks the rows between, and an empty label asks for one", async ({ page }) => {
    const { names } = await seed(page);
    await page.goto("/api/forecasts?show=not-seen");
    await rowOf(page, names[0]).getByRole("checkbox").check();
    await rowOf(page, names[2]).getByRole("checkbox").click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("txn-bulk-count")).toHaveText(/^[3-9]\d* selected$/);
    await bar(page).getByRole("button", { name: "Add label" }).click();
    await expect(page.getByTestId("txn-bulk-error")).toHaveText("Type a label first.");
  });

  test("controller lifecycle: no inline handlers, one POST after arriving through an htmx swap", async ({ page }) => {
    const { names, ids } = await seed(page);
    await page.goto("/days");
    await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
    await withHtmxSwap(page, () => page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByTestId("nav-item-forecasts").click());
    await page.goto("/api/forecasts?show=not-seen");
    const inline = await page.getByTestId("txn-bulk").evaluate((root) =>
      [root, ...Array.from(root.querySelectorAll("*"))].filter((el) => Array.from(el.attributes).some((a) => a.name.startsWith("on"))).length,
    );
    expect(inline).toBe(0);
    await rowOf(page, names[0]).getByRole("checkbox").check();
    await page.getByTestId("txn-bulk-label").fill("once");
    let posts = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/labels/bulk") && r.method() === "POST") posts += 1;
    });
    await apply(page, "Add label");
    await expect(page.getByTestId("undo-notice")).toBeVisible();
    expect(posts).toBe(1);
    expect(await labelsOf(page, ids[0])).toEqual(["once"]);
  });
});
