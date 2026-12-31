import type { Page } from "@playwright/test";

// The sidebar account summary renders its own empty-state; the page's one is the one outside it.
export const pageEmptyState = (page: Page) =>
  page.getByTestId("empty-state").and(page.locator(':not([data-testid="account-summary"] *)'));

export const pageEmptyStateAction = (page: Page) =>
  page.getByTestId("empty-state-action").and(page.locator(':not([data-testid="account-summary"] *)'));
