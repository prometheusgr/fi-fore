import type { Locator, Page } from "@playwright/test";

// Plan items (#2462): one compact row per plan line; Matched, Not seen yet and Not due groups start folded.
export const planRow = (page: Page, text: string | RegExp): Locator => page.getByTestId("txn-row").filter({ hasText: text });

export async function openPlanGroups(page: Page): Promise<void> {
  const folded = page.locator("details.plan-group:not([open]) > summary");
  while ((await folded.count()) > 0) await folded.first().click();
}

export async function planRowAction(page: Page, action: "Edit" | "Delete" | "Find match" | "Skip" | "Change from" | "End after", text?: string | RegExp): Promise<void> {
  await openPlanGroups(page);
  const rows = page.locator('[data-testid="txn-row"][data-forecast-id]');
  const row = (text === undefined ? rows : rows.filter({ hasText: text })).first();
  await row.getByRole("button", { name: /Other actions/ }).click();
  await row.getByRole("menuitem", { name: action }).click();
}

export function shortMonthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

export function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}
