import type { Locator, Page } from "@playwright/test";

// #2338: a Needs review row's secondary actions sit under its Other menu.
export async function chooseOther(row: Locator, item: string | RegExp): Promise<void> {
  await row.getByTestId("row-other").click();
  await row.getByRole("menuitem", { name: item }).click();
}

export function reviewGroup(page: Page, key: string): Locator {
  return page.getByTestId(`review-group-${key}`);
}

// A plan item with a suggested match folds into its transaction's row in Match suggested.
export function suggestedRow(page: Page, forecastId: number | string): Locator {
  return reviewGroup(page, "suggested")
    .getByTestId("txn-row")
    .filter({ has: page.locator(`.btn-confirm-inline[data-forecast-id="${forecastId}"]`) });
}

// Find Match leads a row with no plan item yet, and sits under Other everywhere else.
export async function openFindMatch(row: Locator): Promise<void> {
  const primary = row.locator(".btn-find-match");
  if (await primary.count()) await primary.click();
  else await chooseOther(row, "Find Match");
}

/** No plan item yet shows a category's first rows only (#2557); a test that needs every row on screen opens them all */
export async function showAllNoPlanRows(page: Page): Promise<void> {
  const more = page.getByTestId("review-category-more");
  while ((await more.count()) > 0) await more.first().click();
  await page.evaluate(() => window.scrollTo(0, 0));
}
