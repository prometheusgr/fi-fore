import { expect, type Page } from "@playwright/test";

// The sample opens on Days' Ratio tab (#2169).
export async function openSampleFromSetup(page: Page): Promise<void> {
  await page.goto("/api/setup");
  await page.getByRole("button", { name: "Open sample household" }).click();
  await expect(page).toHaveURL(/\/days\?tab=ratio$/);
}
