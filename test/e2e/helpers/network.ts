import type { Page, Response } from "@playwright/test";

/** For checks that the page ignored a response: its body has arrived and the page had a frame and a task to handle it. */
export async function responseHandled(page: Page, response: Promise<Response>): Promise<void> {
  await (await response).finished();
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
  );
}
