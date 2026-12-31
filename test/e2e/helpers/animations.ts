import type { Locator } from "@playwright/test";

/** Wait until the element's running CSS transitions and animations finish, so its box is final. */
export async function animationsFinished(locator: Locator): Promise<void> {
  await locator.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
}
