import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { getCurrentMonth, getPreviousMonth } from "./helpers/test-data";

// #1469: beside the check-in, the recurring charges no plan item covers, each part linked to its transactions.

function monthsBack(count: number): string[] {
  const months: string[] = [];
  let month = getCurrentMonth();
  for (let i = 0; i < count; i++) {
    month = getPreviousMonth(month);
    months.unshift(month);
  }
  return months;
}

async function seedHistory(page: Page): Promise<void> {
  await page.request.get("/onboarding/skip", { maxRedirects: 0 });
  const account = `Reading Checking ${Date.now()}`;
  expect((await page.request.post("/api/accounts", { form: { name: account, account_type: "cash" } })).ok()).toBe(true);
  for (const month of monthsBack(3)) {
    for (const [day, description, amount, category] of [
      ["05", "CODEHOST INC", -21, "Software"],
      ["09", "CLOUDSTORE 991", -9.99, "Storage"],
    ] as const) {
      const res = await page.request.post("/api/transactions", { data: { date: `${month}-${day}`, account, description, amount, category } });
      expect(res.ok()).toBe(true);
    }
  }
}

test.describe("Unplanned recurring reading on Days (#1469)", () => {
  test("names the charges and links a part to its transactions", async ({ page }) => {
    await seedHistory(page);
    await page.goto("/days?tab=review");

    const reading = page.getByTestId("unplanned-recurring-reading");
    await expect(reading).toHaveText("2 recurring charges are unplanned, $31/month: Software 1, Storage 1.");

    await withHtmxSwap(page, () => reading.getByRole("link", { name: "Software 1" }).click());
    await expect(page).toHaveURL(/\/api\/transactions\?recurring=Software/);
    await expect(page.getByText("CODEHOST INC")).toHaveCount(3);
    await expect(page.getByText("CLOUDSTORE 991")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove filter: Recurring, unplanned: Software" })).toBeVisible();
  });

  test("says nothing once a plan item covers every recurring charge", async ({ page }) => {
    await seedHistory(page);
    for (const [category, amount, notes] of [
      ["Software", -21, "CODEHOST INC"],
      ["Storage", -9.99, "CLOUDSTORE"],
    ] as const) {
      const res = await page.request.post("/api/forecast/items", { data: { category, amount, frequency: "monthly", notes } });
      expect(res.ok()).toBe(true);
    }
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/forecasts/recurring/unplanned")), page.goto("/days?tab=review")]);
    await expect(page.getByTestId("days-tab-review")).toBeVisible();
    await expect(page.getByTestId("unplanned-recurring-reading")).toHaveCount(0);
  });
});
