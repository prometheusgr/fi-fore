import type { Locator, Page } from "@playwright/test";

// Accounts (#2469): one compact row per account, its actions in the row's ⋯.
export const accountRow = (page: Page, name: string): Locator =>
  page.getByTestId("account-row").filter({ has: page.locator(".account-row-title").getByText(name, { exact: true }) });

export const accountMenuButton = (page: Page, name: string): Locator => accountRow(page, name).getByRole("button", { name: `Other actions for ${name}` });

export async function accountRowAction(page: Page, name: string, action: string | RegExp): Promise<void> {
  await accountMenuButton(page, name).click();
  await accountRow(page, name).getByRole("menuitem", { name: action, exact: typeof action === "string" }).click();
}
