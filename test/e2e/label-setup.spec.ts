import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createTransaction, getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2139: Setup › Labels lists every label with its use, and renames or deletes one.

interface Seeded {
  reno: string;
  garden: string;
  paintId: number;
}

async function labelTransaction(page: Page, id: number, labels: string[]): Promise<void> {
  const res = await page.request.put(`/api/transactions/${id}/labels`, { data: { labels } });
  expect(res.ok()).toBe(true);
}

async function seed(page: Page): Promise<Seeded> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const month = getCurrentMonth();
  const reno = `Reno ${stamp}`;
  const garden = `Garden ${stamp}`;
  const paint = await createTransaction(page, { date: `${month}-02`, description: `Paint ${stamp}`, amount: -49.5, category: "Home" });
  const lumber = await createTransaction(page, { date: `${month}-05`, description: `Lumber ${stamp}`, amount: -250.5, category: "Home" });
  await labelTransaction(page, paint.id, [reno]);
  await labelTransaction(page, lumber.id, [reno, garden]);
  return { reno, garden, paintId: paint.id };
}

async function openLabels(page: Page): Promise<void> {
  await page.goto("/api/setup");
  await withHtmxSwap(page, () => page.getByTestId("setup-link-labels").click());
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Labels");
}

function rowOf(page: Page, name: string) {
  return page.getByTestId("label-row").filter({ has: page.getByText(name, { exact: true }) });
}

for (const [device, size] of [
  ["desktop", { width: 1280, height: 800 }],
  ["phone", { width: 375, height: 700 }],
] as const) {
  test.describe(`Setup › Labels (#2139), ${device}`, () => {
    test.use({ viewport: size });

    test("lists each label with its transaction and plan counts", async ({ page }) => {
      const { reno, garden } = await seed(page);
      await openLabels(page);
      await expect(rowOf(page, reno)).toContainText("2 transactions");
      await expect(rowOf(page, garden)).toContainText("1 transaction");
      await expect(rowOf(page, garden)).toContainText("0 plan items");
    });

    test("rename refuses another label's name in words, then renames", async ({ page }) => {
      const { reno, garden, paintId } = await seed(page);
      await openLabels(page);
      await rowOf(page, reno).getByRole("button", { name: `Rename ${reno}` }).click();
      const input = page.getByLabel(`New name for ${reno}`);
      await input.fill(garden.toUpperCase());
      await input.press("Enter");
      await expect(page.getByRole("alert")).toContainText(`A label named ${garden} already exists`);
      await expect(rowOf(page, reno)).toHaveCount(1);

      const renamed = `Remodel ${reno}`;
      await input.fill(renamed);
      await withHtmxSwap(page, () => input.press("Enter"));
      await expect(rowOf(page, renamed)).toContainText("2 transactions");
      await expect(rowOf(page, reno)).toHaveCount(0);
      const shown = await page.request.get(`/api/transactions/${paintId}/labels`);
      expect((await shown.json()).data.labels).toEqual([renamed]);
    });

    test("delete names the label, then removes it from every item", async ({ page }) => {
      const { reno, garden, paintId } = await seed(page);
      await openLabels(page);
      await rowOf(page, reno).getByRole("button", { name: `Delete ${reno}` }).click();
      await expect(page.getByRole("alertdialog")).toContainText(`Delete the label ${reno}?`);
      await page.getByRole("button", { name: "Keep label" }).click();
      await expect(rowOf(page, reno)).toHaveCount(1);

      await rowOf(page, reno).getByRole("button", { name: `Delete ${reno}` }).click();
      await withHtmxSwap(page, () => page.getByRole("button", { name: `Delete label ${reno}` }).click());
      await expect(rowOf(page, reno)).toHaveCount(0);
      await expect(rowOf(page, garden)).toHaveCount(1);
      const shown = await page.request.get(`/api/transactions/${paintId}/labels`);
      expect((await shown.json()).data.labels).toEqual([]);
    });

    test("page does not scroll sideways", async ({ page }) => {
      await seed(page);
      await openLabels(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("Setup › Labels (#2139), lifecycle", () => {
  test("no inline handlers, and one request per Save after swaps", async ({ page }) => {
    const { reno } = await seed(page);
    for (let swap = 0; swap < 2; swap++) await openLabels(page);
    const inline = await page.evaluate(
      () => Array.from(document.querySelectorAll("[data-testid='labels-setup'] *")).filter((el) => Array.from(el.attributes).some((a) => a.name.startsWith("on"))).length,
    );
    expect(inline).toBe(0);
    const patches: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().includes("/labels/")) patches.push(r.url());
    });
    await rowOf(page, reno).getByRole("button", { name: `Rename ${reno}` }).click();
    await page.getByLabel(`New name for ${reno}`).fill(`${reno} v2`);
    await withHtmxSwap(page, () => page.getByRole("button", { name: "Save", exact: true }).click());
    await expect(rowOf(page, `${reno} v2`)).toHaveCount(1);
    expect(patches).toHaveLength(1);
  });
});
