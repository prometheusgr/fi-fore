import type { Page } from "@playwright/test";

/**
 * htmx 1.x binds hx-* on swapped content only in its settle task, ~20ms after the
 * swap lands. A control used before the settle is inert: no request is sent.
 * These helpers wait for that settle instead of guessing with a timeout.
 */
function installSettleWaiter(): void {
  const scope = window as unknown as { __htmxSettle?: Promise<void> };
  // Only a request that starts after the waiter is armed can end the wait, so a
  // settle left over from an earlier swap cannot end it early.
  const started = new WeakSet<object>();
  scope.__htmxSettle = new Promise<void>((resolve) => {
    document.addEventListener("htmx:beforeRequest", (event) => {
      started.add((event as CustomEvent).detail);
    });
    document.addEventListener("htmx:afterSettle", (event) => {
      if (started.has((event as CustomEvent).detail)) resolve();
    });
  });
}

async function waitForHtmxSettled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const scope = window as unknown as { __htmxSettle?: Promise<void> };
    if (!scope.__htmxSettle) {
      throw new Error(
        "No htmx settle waiter armed. Use withHtmxSwap() or gotoAndWaitForHtmxSettle().",
      );
    }
    await scope.__htmxSettle;
  });
}

/** Run an action that swaps content in, then wait until htmx settled the new content. */
export async function withHtmxSwap(
  page: Page,
  action: () => Promise<void>,
): Promise<void> {
  await page.evaluate(installSettleWaiter);
  await action();
  await waitForHtmxSettled(page);
}

/** Load a page and wait until htmx settled the swap it boots with. */
export async function gotoAndWaitForHtmxSettle(
  page: Page,
  url: string,
): Promise<void> {
  await page.addInitScript(installSettleWaiter);
  await page.goto(url);
  await waitForHtmxSettled(page);
}

/** Run an action that sends an htmx request to `path`, then wait until htmx and the page's own afterRequest handlers have handled its answer. */
export async function withHtmxRequest(
  page: Page,
  path: string,
  action: () => Promise<void>,
): Promise<void> {
  await page.evaluate((requestPath) => {
    type Detail = { pathInfo?: { requestPath?: string } };
    const scope = window as unknown as { __htmxRequest?: Promise<void> };
    const started = new WeakSet<object>();
    document.addEventListener("htmx:beforeRequest", (event) => {
      const detail = (event as CustomEvent<Detail>).detail;
      if (detail.pathInfo?.requestPath === requestPath) started.add(detail);
    });
    // Registered after the page's own listeners on document, so it fires after them.
    scope.__htmxRequest = new Promise<void>((resolve) => {
      document.addEventListener("htmx:afterRequest", (event) => {
        if (started.has((event as CustomEvent).detail)) resolve();
      });
    });
  }, path);
  await action();
  await page.evaluate(async () => {
    await (window as unknown as { __htmxRequest?: Promise<void> }).__htmxRequest;
  });
}
