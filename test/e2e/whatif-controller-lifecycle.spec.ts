import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { getCurrentMonth, getNextMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2466: public/whatif-controller.js binds What-if once per page node and again after each htmx swap, with no inline handlers.

const ROOT = '[data-controller="whatif"]';

async function seed(page: Page): Promise<number[]> {
  await seedOnboardedHousehold(page);
  const start = getNextMonth(getCurrentMonth());
  const ids: number[] = [];
  for (const name of ["A car", "A child"]) {
    const res = await page.request.post("/api/scenarios", {
      data: { name, start_month: start, items: [{ category: "Groceries", title: `${name} line`, amount: -100, frequency: "monthly", target_month: start }] },
    });
    ids.push((await res.json()).id);
  }
  return ids;
}

async function inlineHandlers(page: Page): Promise<number> {
  return page.evaluate(
    (selector) =>
      Array.from(document.querySelectorAll(`${selector}, ${selector} *, #forecast-modal *, #whatif-dialog *`)).filter((el) =>
        Array.from(el.attributes).some((attr) => attr.name.startsWith("on")),
      ).length,
    ROOT,
  );
}

test.describe("What-if - controller lifecycle", () => {
  test("has no inline handlers, before and after a chip's swap", async ({ page }) => {
    const [car, child] = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    expect(await inlineHandlers(page)).toBe(0);
    await page.getByTestId("whatif-chip").filter({ hasText: "A child" }).click();
    await expect(page).toHaveURL(new RegExp(`compare=${car},${child}$`));
    expect(await inlineHandlers(page)).toBe(0);
  });

  test("binds the swapped-in page once: chips, Together, then the in-place form opens once under its row", async ({ page }) => {
    const [car, child] = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    await expect(page.locator(ROOT)).toHaveAttribute("data-bound", "true");

    await page.getByTestId("whatif-chip").filter({ hasText: "A child" }).click();
    await expect(page).toHaveURL(new RegExp(`compare=${car},${child}$`));
    await page.getByTestId("whatif-together").click();
    await expect(page).toHaveURL(/together=1$/);
    await expect(page.locator(ROOT)).toHaveAttribute("data-bound", "true");

    const row = page.locator('[data-state="what-if-line"]').filter({ hasText: "A child line" });
    await row.getByRole("button", { name: /Other actions/ }).click();
    await row.getByTestId("plan-edit").click();
    await expect(page.locator("#forecast-modal.is-in-place")).toHaveCount(1);
    expect(await page.locator("#forecast-modal").evaluate((el) => el.previousElementSibling?.textContent ?? "")).toContain("A child line");

    await page.getByTestId("forecast-modal").getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("#forecast-modal.is-in-place")).toHaveCount(0);
    await expect(page.getByTestId("forecast-modal")).not.toHaveClass(/active/);
  });

  test("an htmx reload after a save keeps one binding: one delete, one request", async ({ page }) => {
    const [car] = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    const row = page.locator('[data-state="what-if-line"]').first();
    await row.getByRole("button", { name: /Other actions/ }).click();
    await row.getByTestId("plan-edit").click();
    await page.locator("#forecast-amount").fill("-120");
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/scenarios?compare=")), page.getByRole("button", { name: "Save changes" }).click()]);
    await expect(page.locator(ROOT)).toHaveAttribute("data-bound", "true");

    const deletes: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "DELETE") deletes.push(r.url());
    });
    const fresh = page.locator('[data-state="what-if-line"]').first();
    await fresh.getByRole("button", { name: /Other actions/ }).click();
    await Promise.all([page.waitForResponse((r) => r.request().method() === "DELETE"), fresh.getByTestId("plan-delete").click()]);
    await expect(page.getByTestId("undo-notice")).toBeVisible();
    expect(deletes).toHaveLength(1);
  });

  test("after a chip's htmx swap, Add to plan… opens its popover once and adds with one request (#2467)", async ({ page }) => {
    const [car, child] = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    await page.getByTestId("whatif-chip").filter({ hasText: "A child" }).click();
    await expect(page).toHaveURL(new RegExp(`compare=${car},${child}$`));
    await expect(page.locator(ROOT)).toHaveAttribute("data-bound", "true");
    expect(await inlineHandlers(page)).toBe(0);

    await page.getByRole("button", { name: "Add to plan…" }).first().click();
    await expect(page.locator('[data-testid="whatif-plan-popover"]:not([hidden])')).toHaveCount(1);
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/scenarios/plan")) posts.push(r.url());
    });
    const popover = page.getByRole("dialog", { name: "Add A car to the plan" });
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/scenarios/plan")), popover.getByRole("button", { name: "Add to plan" }).click()]);
    await expect(page.getByTestId("undo-notice")).toBeVisible();
    expect(posts).toHaveLength(1);
    await expect(page.locator(ROOT)).toHaveAttribute("data-bound", "true");
  });
});
