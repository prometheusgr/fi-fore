import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  createCategory,
  createTransaction,
  getCurrentMonth,
  seedOnboardedHousehold,
} from "./helpers/test-data";

// #1105, #2428: every control a Transactions row shows is big enough to hit and fully visible without hovering.

const DESKTOP = { width: 1366, height: 900 };

async function seedRow(page: Page): Promise<string> {
  await seedOnboardedHousehold(page);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const category = `E2E-RA-${stamp}`;
  const description = `E2E-RowActions-${stamp}`;
  await createCategory(page, category);
  await createTransaction(page, {
    date: `${getCurrentMonth()}-05`,
    description,
    amount: -12.34,
    category,
  });
  return description;
}

function rowControls(row: Locator, description: string): Locator[] {
  return [
    row.getByRole("button", { name: `Change category of ${description}` }),
    row.getByRole("button", { name: `Change bucket of ${description}` }),
    row.getByRole("button", { name: "Find Match" }),
    row.getByRole("button", { name: `Other actions for ${description}` }),
  ];
}

async function openRow(page: Page, description: string): Promise<Locator> {
  await page.goto(`/api/transactions?description=${encodeURIComponent(description)}`);
  const row = page.getByTestId("txn-row").filter({ hasText: description });
  await expect(row).toBeVisible();
  await page.mouse.move(0, 0);
  return row;
}

async function expectTargetsAtLeast(controls: Locator[], min: number): Promise<void> {
  for (const control of controls) {
    const box = await control.boundingBox();
    const label = (await control.getAttribute("aria-label")) ?? (await control.innerText());
    expect(box, label).not.toBeNull();
    expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(min);
    expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(min);
  }
}

async function expectVisibleAtRest(controls: Locator[]): Promise<void> {
  for (const control of controls) {
    await expect(control).toBeVisible();
    const opacity = await control.evaluate((el) => {
      let product = 1;
      for (let node: Element | null = el; node; node = node.parentElement) {
        product *= Number(getComputedStyle(node).opacity);
      }
      return product;
    });
    expect(opacity, `${await control.getAttribute("aria-label")} opacity at rest`).toBe(1);
  }
}

test.describe("Transactions row actions (#1105, #2428)", () => {
  test.describe("on a desktop", () => {
    test.use({ viewport: DESKTOP });

    test("are at least 32x32 and fully visible without hovering", async ({ page }) => {
      const description = await seedRow(page);
      const row = await openRow(page, description);

      await expectVisibleAtRest(rowControls(row, description));
      await expectTargetsAtLeast(rowControls(row, description), 32);
    });
  });

  test.describe("on a touch screen", () => {
    test.use({ viewport: DESKTOP, hasTouch: true, isMobile: true });

    test("are at least 44x44", async ({ page }) => {
      const description = await seedRow(page);
      const row = await openRow(page, description);

      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      await expectTargetsAtLeast(rowControls(row, description), 44);
    });
  });
});
