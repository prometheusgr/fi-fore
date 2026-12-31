import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { gotoAndWaitForHtmxSettle, withHtmxSwap } from "./helpers/htmx";
import { planRow, shortMonthLabel } from "./helpers/planItems";
import { getCurrentMonth, getNextMonth, seedOnboardedHousehold } from "./helpers/test-data";
import { openSampleFromSetup } from "./helpers/sample";

// Update plan (#2464): the shared plan item form opens with the months behind the number, a short choice, and Undo after Save.

const NEXT = shortMonthLabel(getNextMonth(getCurrentMonth()));

async function openSampleHousehold(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  await openSampleFromSetup(page);
  // The sample lasts the day on this worker: start each test from a fresh one, since these tests change its plan.
  expect((await page.request.post("/api/sample/reset")).ok()).toBe(true);
}

const dialogOf = (page: Page) => page.locator("#forecast-modal");

async function groceriesRow(page: Page): Promise<Locator> {
  const row = planRow(page, "Groceries").filter({ has: page.getByTestId("plan-update") });
  await expect(row).toHaveCount(1);
  return row;
}

async function openFromRow(page: Page): Promise<Locator> {
  await gotoAndWaitForHtmxSettle(page, "/api/forecasts");
  const row = await groceriesRow(page);
  await Promise.all([page.waitForResponse((r) => r.url().includes("/update-plan")), row.getByRole("button", { name: "Update plan for Groceries" }).click()]);
  const dialog = dialogOf(page);
  await expect(dialog.getByRole("heading", { name: "Update Groceries" })).toBeVisible();
  await expect(dialog.getByTestId("update-plan-chart")).toBeVisible();
  return dialog;
}

const signed = (amount: number) => `${amount < 0 ? "−" : ""}$${Math.abs(amount).toLocaleString("en-US")}`;

async function noClippedLabels(dialog: Locator): Promise<void> {
  const clipped = await dialog.evaluate((root) =>
    Array.from(root.querySelectorAll("label, legend, .update-plan-why, .update-plan-amount, .update-plan-months span, [data-testid='update-plan-keeps'], button"))
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.textContent?.trim()),
  );
  expect(clipped).toEqual([]);
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test.describe(`Update plan at ${viewport.width} (#2464)`, () => {
    test.use({ viewport });

    test("shows the months behind the number, then Save changes the line from the month picked, with Undo", async ({ page }) => {
      await openSampleHousehold(page);
      const dialog = await openFromRow(page);

      await expect(dialog.getByTestId("update-plan-bar")).toHaveCount(4);
      await expect(dialog.getByTestId("update-plan-tag")).toContainText("months running");
      const average = dialog.getByRole("radio", { name: /the .+ average/ });
      await expect(average).toBeChecked();
      await expect(average).toBeFocused();
      await expect(dialog.getByLabel("Starting", { exact: true })).toHaveValue(getNextMonth(getCurrentMonth()));
      await expect(dialog.getByTestId("update-plan-keeps")).toHaveText(`Months before ${NEXT} keep −$620.00.`);
      await expect(dialog.getByLabel("Category *")).toBeHidden();
      await expect(dialog.getByRole("button", { name: "All fields" })).toHaveAttribute("aria-expanded", "false");

      const highest = dialog.getByRole("radio", { name: /the highest month/ });
      await highest.check();
      const amount = Number(await highest.getAttribute("data-amount"));
      const save = dialog.getByRole("button", { name: `Update to ${signed(amount)} from ${NEXT}` });
      await expect(save).toBeVisible();
      await noClippedLabels(dialog);
      if (viewport.width === 390) {
        const sheet = (await dialog.locator(".modal-content").boundingBox())!;
        expect(Math.round(sheet.x)).toBe(0);
        expect(Math.round(sheet.width)).toBe(390);
        expect(Math.round(sheet.y + sheet.height)).toBe(844);
        for (const target of await dialog.locator(".update-plan-option, .form-actions .btn, [data-testid='forecast-all-fields-toggle']").all()) {
          expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        for (const button of await dialog.locator(".form-actions .btn").all()) {
          const box = (await button.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(390);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      }

      await withHtmxSwap(page, () => save.click());
      await expect(dialog).toBeHidden();
      const notice = page.getByTestId("undo-notice");
      await expect(notice).toContainText(`Groceries is -$${Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: 2 })} from ${NEXT}.`);
      await expect(notice.getByRole("button", { name: "Undo" })).toBeFocused();
      const line = await page.request.get("/api/forecast/items").then((r) => r.json());
      const groceries = line.data.items.filter((item: { category: string }) => item.category === "Groceries");
      expect(groceries.map((item: { amount: number }) => item.amount).sort()).toEqual([amount, -620].sort());

      await withHtmxSwap(page, () => notice.getByRole("button", { name: "Undo" }).click());
      await expect((await groceriesRow(page)).getByRole("button", { name: "Update plan for Groceries" })).toBeVisible();
      const after = await page.request.get("/api/forecast/items").then((r) => r.json());
      expect(after.data.items.filter((item: { category: string }) => item.category === "Groceries").map((item: { amount: number }) => item.amount)).toEqual([-620]);
    });

    test("Month's Update plan lands on Plan items with Off plan, the dialog open and Back to Trends", async ({ page }) => {
      await openSampleHousehold(page);
      expect((await page.request.put("/api/month/range", { form: { range: "12" } })).ok()).toBe(true);
      await gotoAndWaitForHtmxSettle(page, "/api/month");
      for (const toggle of await page.getByTestId("month-group-toggle").all()) await toggle.click();
      const link = page.getByRole("link", { name: /^Update plan to \$/ }).first();
      const category = (await link.locator("xpath=ancestor::tr").getAttribute("data-category"))!;
      await Promise.all([page.waitForResponse((r) => r.url().includes("/update-plan")), link.click()]);

      const dialog = dialogOf(page);
      await expect(dialog.getByRole("heading", { name: new RegExp(`^Update `) })).toBeVisible();
      await expect(dialog.getByTestId("update-plan-chart")).toBeVisible();
      await expect(page).toHaveURL(/\/api\/forecasts\?.*show=off-plan/);
      await expect(page).not.toHaveURL(/update=/);
      await expect(page.getByTestId("plan-show").getByRole("button", { name: /Off plan/ })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("link", { name: "‹ Back to Trends" })).toBeAttached();
      expect(category.length).toBeGreaterThan(0);

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await page.reload();
      await expect(dialog).toBeHidden();
      await withHtmxSwap(page, () => page.getByRole("link", { name: "‹ Back to Trends" }).click());
      await expect(page).toHaveURL(/\/api\/month$/);
    });
  });
}

test.describe("Update plan › All fields (#2464)", () => {
  test("folds the whole form, takes the picked amount into it, and saves the line as Edit does", async ({ page }) => {
    await openSampleHousehold(page);
    const dialog = await openFromRow(page);
    const average = Number(await dialog.getByRole("radio", { name: /the .+ average/ }).getAttribute("data-amount"));

    await dialog.getByRole("button", { name: "All fields" }).click();
    await expect(dialog.getByRole("button", { name: "All fields" })).toHaveAttribute("aria-expanded", "true");
    await expect(dialog.getByLabel("Amount *")).toHaveValue(average.toFixed(2));
    await expect(dialog.getByRole("radio", { name: /average/ })).toBeHidden();
    await expect(dialog.getByTestId("update-plan-chart")).toBeVisible();
    await dialog.getByLabel("Name", { exact: true }).fill("Food shop");
    await withHtmxSwap(page, () => dialog.getByRole("button", { name: "Save changes" }).click());
    await expect(dialog).toBeHidden();
    const items = (await (await page.request.get("/api/forecast/items")).json()).data.items.filter((item: { category: string }) => item.category === "Groceries");
    expect(items.map((item: { title: string; amount: number }) => [item.title, item.amount])).toEqual([["Food shop", average]]);
  });

  test("when the months can't be read, the whole form stays open and saves, with no All fields to fold it", async ({ page }) => {
    await openSampleHousehold(page);
    await page.route("**/update-plan*", (route) => route.fulfill({ status: 500, body: "down" }));
    await gotoAndWaitForHtmxSettle(page, "/api/forecasts");
    const row = await groceriesRow(page);
    await row.getByRole("button", { name: "Update plan for Groceries" }).click();
    const dialog = dialogOf(page);
    await expect(dialog.getByRole("alert")).toContainText("Couldn't read this line's months");
    await expect(dialog.getByRole("button", { name: "All fields" })).toBeHidden();
    await dialog.getByLabel("Amount *").fill("-640");
    await withHtmxSwap(page, () => dialog.getByRole("button", { name: "Save changes" }).click());
    await expect(dialog).toBeHidden();
    const items = (await (await page.request.get("/api/forecast/items")).json()).data.items.filter((item: { category: string }) => item.category === "Groceries");
    expect(items.map((item: { amount: number }) => item.amount)).toEqual([-640]);
  });

  test("Another amount reads as money out on an expense line", async ({ page }) => {
    await openSampleHousehold(page);
    const dialog = await openFromRow(page);
    await dialog.getByLabel(/Another amount, a month, money out/).fill("650");
    await expect(dialog.getByRole("radio", { name: "Another amount" })).toBeChecked();
    await expect(dialog.getByRole("button", { name: `Update to −$650 from ${NEXT}` })).toBeVisible();
  });
});
