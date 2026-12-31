import type { Page } from "@playwright/test";
import { planRowAction } from "./helpers/planItems";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import {
  createCategory,
  createForecast,
  createTransaction,
  deleteForecast,
  getCurrentMonth,
} from "./helpers/test-data";

/**
 * #490: the desktop app gets a find bar, because an Electron window has no
 * browser find of its own.
 */

type FindCalls = { find: Array<{ text: string; options?: unknown }>; stop: string[] };

/** Stands in for the Electron preload bridge. */
async function stubDesktopBridge(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const listeners: Record<string, Array<(data?: unknown) => void>> = {};
    const calls = { find: [] as Array<{ text: string; options?: unknown }>, stop: [] as string[] };
    (window as unknown as Record<string, unknown>)["electronAPI"] = {
      findInPage: (text: string, options?: unknown) => {
        calls.find.push({ text, options });
        const typed =
          (document.querySelector('[data-testid="find-input"]') as HTMLInputElement | null)?.value || "";
        const bodyText = `${(document.body && document.body.innerText) || ""} ${typed}`;
        const needle = (text || "").toLowerCase();
        const haystack = bodyText.toLowerCase();
        let matches = 0;
        let index = 0;
        while (needle && (index = haystack.indexOf(needle, index)) !== -1) {
          matches += 1;
          index += needle.length;
        }
        setTimeout(() => {
          (listeners["found-in-page"] || []).forEach((cb) =>
            cb({ matches, activeMatchOrdinal: matches ? 1 : 0 }),
          );
        }, 0);
      },
      stopFindInPage: (action: string) => {
        calls.stop.push(action);
      },
      onFoundInPage: (cb: (data?: unknown) => void) => {
        listeners["found-in-page"] = listeners["found-in-page"] || [];
        listeners["found-in-page"].push(cb);
      },
      onFindOpen: (cb: () => void) => {
        listeners["find-open"] = listeners["find-open"] || [];
        listeners["find-open"].push(cb);
      },
    };
    (window as unknown as Record<string, unknown>)["__findCalls"] = calls;
  });
}

async function findCalls(page: Page): Promise<FindCalls> {
  return page.evaluate(
    () => (window as unknown as Record<string, unknown>)["__findCalls"] as FindCalls,
  );
}

test.describe("Find bar controller", () => {
  test("Ctrl+F opens the bar and focuses the input", async ({ page }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    await expect(page.getByTestId("nav-bar")).toBeVisible();

    await page.keyboard.press("Control+f");
    await expect(page.getByTestId("find-bar")).toBeVisible();
    await expect(page.getByTestId("find-input")).toBeFocused();
  });

  test("typing a known word reports a match count", async ({ page }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    await page.keyboard.press("Control+f");
    await page.getByTestId("find-input").fill("fi-fore");

    await expect(page.getByTestId("find-count")).not.toHaveText("0 of 0");
    const calls = await findCalls(page);
    expect(calls.find.at(-1)?.text).toBe("fi-fore");
  });

  test("the input keeps focus when Electron moves focus to the page after a search", async ({
    page,
  }) => {
    await stubDesktopBridge(page);
    await page.addInitScript(() => {
      type Bridge = { findInPage: (text: string, options?: unknown) => void };
      const api = (window as unknown as Record<string, Bridge>)["electronAPI"]!;
      const find = api.findInPage;
      api.findInPage = (text: string, options?: unknown) => {
        setTimeout(() => (document.activeElement as HTMLElement | null)?.blur(), 0);
        find(text, options);
      };
    });
    await page.goto("/days");
    await page.keyboard.press("Control+f");
    await page.getByTestId("find-input").fill("fi-fore");

    await expect(page.getByTestId("find-count")).not.toHaveText("0 of 0");
    await expect(page.getByTestId("find-input")).toBeFocused();
  });

  test("Enter and Shift+Enter move between matches", async ({ page }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    await page.keyboard.press("Control+f");
    await page.getByTestId("find-input").fill("fi-fore");

    await page.getByTestId("find-input").press("Enter");
    await page.getByTestId("find-input").press("Shift+Enter");

    const calls = await findCalls(page);
    expect(calls.find.at(-1)?.options).toMatchObject({ forward: false });
  });

  test("Escape closes the bar and clears the highlights", async ({ page }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    await page.keyboard.press("Control+f");
    await page.getByTestId("find-input").fill("fi-fore");
    await page.keyboard.press("Escape");

    await expect(page.getByTestId("find-bar")).toBeHidden();
    const calls = await findCalls(page);
    expect(calls.stop).toContain("clearSelection");
  });

  test("the expand button opens the collapsed category rows", async ({ page }) => {
    const category = `E2E-Find-${Date.now()}`;
    await createCategory(page, category);
    await createTransaction(page, {
      date: `${getCurrentMonth()}-05`,
      description: `Find ${category}`,
      amount: -12,
      category,
    });
    await stubDesktopBridge(page);
    await page.goto("/days?tab=categories");
    await page.keyboard.press("Control+f");

    const expand = page.getByTestId("find-expand-groups");
    await expect(expand).toBeVisible();
    await expand.click();

    const collapsed = page.locator('[data-action="toggle-category"][aria-expanded="false"]');
    await expect(collapsed).toHaveCount(0);
  });

  test("without the desktop bridge the browser keeps its own find", async ({
    page,
  }) => {
    await page.goto("/days");
    await expect(page.getByTestId("nav-bar")).toBeVisible();

    const prevented = await page.evaluate(async () => {
      const seen: boolean[] = [];
      const record = (event: KeyboardEvent) => seen.push(event.defaultPrevented);
      window.addEventListener("keydown", record);
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }),
      );
      window.removeEventListener("keydown", record);
      return seen;
    });

    expect(prevented.every((value) => value === false)).toBe(true);
    await expect(page.getByTestId("find-bar")).toHaveCount(0);
  });

  test("the bar has no inline handlers and survives an HTMX swap", async ({
    page,
  }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    await page.keyboard.press("Control+f");
    await expect(page.getByTestId("find-bar")).toBeVisible();

    await expect(
      page.locator('[data-testid="find-bar"] [onclick], [data-testid="find-bar"] [onchange]'),
    ).toHaveCount(0);

    await page.getByTestId("nav-bar").getByTestId("nav-item-month").click();
    await expect(page.getByTestId("find-bar")).toHaveCount(1);
  });

  test("the find input's own text is not counted as a match (#1485)", async ({ page }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    await page.keyboard.press("Control+f");
    await page.getByTestId("find-input").fill("zzqqxx");

    await expect(page.getByTestId("find-count")).toHaveText("0 of 0");
  });

  test("Ctrl+F then typing works after the bar is rebuilt by a body swap (#1485)", async ({
    page,
  }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    await expect(page.getByTestId("find-bar")).toHaveCount(1);

    await page.evaluate(() => {
      document.querySelector('[data-testid="find-bar"]')?.remove();
      document.dispatchEvent(new Event("htmx:afterSwap", { bubbles: true }));
    });
    await expect(page.getByTestId("find-bar")).toHaveCount(1);

    await page.keyboard.press("Control+f");
    await page.getByTestId("find-input").fill("fi-fore");
    await expect(page.getByTestId("find-count")).not.toHaveText("0 of 0");
    await page.getByTestId("find-input").press("Escape");
    await expect(page.getByTestId("find-bar")).toBeHidden();
  });

  test("focusing a field outside the bar closes it and clears the highlights (#1485)", async ({
    page,
  }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    await page.keyboard.press("Control+f");
    await page.getByTestId("find-input").fill("fi-fore");
    await expect(page.getByTestId("find-count")).not.toHaveText("0 of 0");

    await page.evaluate(() => {
      const field = document.createElement("input");
      field.id = "outside-field";
      document.body.prepend(field);
      field.focus();
    });

    await expect(page.getByTestId("find-bar")).toBeHidden();
    await expect(page.locator("#outside-field")).toBeFocused();
    const calls = await findCalls(page);
    expect(calls.stop).toContain("clearSelection");
  });

  test("a late find result does not pull focus off the forecast edit field (#1485)", async ({
    page,
  }) => {
    await createCategory(page, "Find Edit Category");
    const forecast = await createForecast(page, {
      category: "Find Edit Category",
      amount: -42,
      frequency: "monthly",
      account_type: "cash",
      forecast_type: "transaction",
    });
    await stubDesktopBridge(page);
    await page.addInitScript(() => {
      type Bridge = { findInPage: (text: string, options?: unknown) => void };
      const api = (window as unknown as Record<string, Bridge>)["electronAPI"]!;
      const find = api.findInPage;
      api.findInPage = (text: string, options?: unknown) => {
        setTimeout(() => find(text, options), 400);
      };
    });
    await page.goto("/api/forecasts");
    await page.keyboard.press("Control+f");
    await page.getByTestId("find-input").fill("Find Edit");
    await planRowAction(page, "Edit");

    const amount = page.locator("#forecast-modal").getByLabel("Amount *");
    await expect(amount).toBeFocused();
    await expect.poll(async () => (await findCalls(page)).find.length).toBeGreaterThan(0);
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await expect(amount).toBeFocused();
    await page.keyboard.type("77");
    await expect(amount).toHaveValue(/77/);
    await deleteForecast(page, forecast.id);
  });

  test("the controller is exposed for the app shell", async ({ page }) => {
    await stubDesktopBridge(page);
    await page.goto("/days");
    const controller = await page.evaluate(
      () => typeof (window as unknown as AppWindow).FindBarController,
    );
    expect(controller).toBe("object");
  });
});
