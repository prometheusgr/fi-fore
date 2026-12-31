import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createForecast, getCurrentMonth, getNextMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2467 (What-if: Add to plan from a month, with Undo, in place of Activate) at 1280 and 390.

function monthsAhead(count: number): string {
  let month = getCurrentMonth();
  for (let i = 0; i < count; i++) month = getNextMonth(month);
  return month;
}

function monthWords(month: string, format: "long" | "short"): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(year, number - 1, 1).toLocaleDateString("en-US", { year: "numeric", month: format });
}

async function createWhatIf(page: Page, name: string, start: string, category: string): Promise<number> {
  const res = await page.request.post("/api/scenarios", {
    data: { name, start_month: start, items: [{ category, title: `${name} line`, amount: -500, frequency: "monthly", target_month: start }] },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).id;
}

async function seed(page: Page): Promise<{ car: number; child: number }> {
  await seedOnboardedHousehold(page);
  const month = getCurrentMonth();
  await createForecast(page, { category: "Paycheck", amount: 5700, frequency: "monthly", target_month: month });
  await createForecast(page, { category: "Home Mortgage", amount: -1650, frequency: "monthly", target_month: month });
  const car = await createWhatIf(page, "A car", monthsAhead(3), "Automotive");
  const child = await createWhatIf(page, "A child", monthsAhead(6), "Childcare");
  return { car, child };
}

const group = (page: Page, name: string) => page.getByTestId("whatif-group").filter({ has: page.getByRole("heading", { name, exact: true }) });

test.describe("What-if: Add to plan at 1280", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("Add to plan… opens over its column from its first month; a later month adds it from then, with Undo", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);

    const opener = page.getByRole("button", { name: "Add to plan…" });
    await opener.click();
    const popover = page.getByRole("dialog", { name: "Add A car to the plan" });
    await expect(popover).toBeVisible();
    await expect(opener).toHaveAttribute("aria-expanded", "true");
    const month = popover.getByLabel("From");
    await expect(month).toBeFocused();
    await expect(month).toHaveValue(monthsAhead(3));
    const column = (await page.locator(`.whatif-compare th[data-col="${car}"]`).boundingBox())!;
    const box = (await popover.boundingBox())!;
    expect(box.x + box.width, "the popover sits over its own column").toBeGreaterThan(column.x);

    const later = monthsAhead(5);
    await month.selectOption(later);
    await expect(popover.getByTestId("whatif-plan-effect")).toContainText(`count its 1 line from ${monthWords(later, "long")}.`);
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/scenarios/plan")), popover.getByRole("button", { name: "Add to plan" }).click()]);

    await expect(page.getByTestId("undo-notice")).toContainText(`Added A car to the plan from ${monthWords(later, "long")}.`);
    await expect(group(page, "A car").getByTestId("whatif-state")).toHaveText(`In the plan from ${monthWords(later, "short")}`);
    await expect(page.getByRole("button", { name: "Add to plan…" })).toHaveCount(0);

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(group(page, "A car").getByTestId("whatif-state")).toHaveText("Trying");
    await expect(page.getByRole("button", { name: "Add to plan…" })).toBeVisible();
  });

  test("Escape and Cancel close the popover without a change, back on its button", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    const opener = page.getByRole("button", { name: "Add to plan…" });
    await opener.click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("whatif-plan-popover").first()).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(opener).toHaveAttribute("aria-expanded", "false");

    await opener.click();
    await page.getByRole("dialog", { name: "Add A car to the plan" }).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("whatif-plan-popover").first()).toBeHidden();
    await expect(group(page, "A car").getByTestId("whatif-state")).toHaveText("Trying");
  });

  test("Add both… on Together adds both what-ifs in one step, and one Undo takes both back", async ({ page }) => {
    const { car, child } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car},${child}&together=1`);

    await page.getByRole("button", { name: "Add both…" }).click();
    const popover = page.getByRole("dialog", { name: "Add A car and A child to the plan" });
    await expect(popover.getByLabel("From")).toHaveValue(monthsAhead(3));
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(r.url());
    });
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/scenarios/plan")), popover.getByRole("button", { name: "Add both to the plan" }).click()]);

    await expect(page.getByTestId("undo-notice")).toContainText(`Added A car and A child to the plan from ${monthWords(monthsAhead(3), "long")}.`);
    await expect(page.getByTestId("whatif-state")).toHaveText(["In the plan", "In the plan"]);
    expect(posts.filter((url) => url.includes("/api/scenarios/"))).toHaveLength(1);

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("whatif-state")).toHaveText(["Trying", "Trying"]);
  });

  test("Take out of the plan… under ⋯ takes it out from a month, with Undo", async ({ page }) => {
    const { car } = await seed(page);
    await page.request.post("/api/scenarios/plan", { data: { ids: [car], month: monthsAhead(3) } });
    await page.goto(`/api/scenarios?compare=${car}`);

    await group(page, "A car").getByRole("button", { name: "Other actions for A car", exact: true }).click();
    await group(page, "A car").getByRole("menuitem", { name: "Take out of the plan…" }).click();
    const popover = page.getByRole("dialog", { name: "Take A car out of the plan" });
    await expect(popover.getByLabel("From")).toHaveValue(monthsAhead(3));
    const out = monthsAhead(8);
    await popover.getByLabel("From").selectOption(out);
    await popover.getByRole("button", { name: "Take out of the plan" }).click();

    await expect(page.getByTestId("undo-notice")).toContainText(`Took A car out of the plan from ${monthWords(out, "long")}.`);
    await expect(group(page, "A car").getByTestId("whatif-state")).toHaveText(`In the plan until ${monthWords(monthsAhead(7), "short")}`);

    await page.getByTestId("undo-notice").getByRole("button", { name: "Undo" }).click();
    await expect(group(page, "A car").getByTestId("whatif-state")).toHaveText("In the plan");
  });

  test("a month the server refuses shows the reason in the popover", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    await page.request.post("/api/scenarios/plan", { data: { ids: [car], month: monthsAhead(3) } });
    await page.getByRole("button", { name: "Add to plan…" }).click();
    const popover = page.getByRole("dialog", { name: "Add A car to the plan" });
    await popover.getByRole("button", { name: "Add to plan" }).click();
    await expect(popover.getByTestId("whatif-plan-error")).toHaveText("A car is already in the plan");
  });
});

test.describe("What-if: Add to plan at 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the popover is a sheet along the bottom, and the page never scrolls sideways", async ({ page }) => {
    const { car } = await seed(page);
    await page.goto(`/api/scenarios?compare=${car}`);
    await page.getByRole("button", { name: "Add to plan…" }).click();
    const sheet = page.getByRole("dialog", { name: "Add A car to the plan" });
    await expect(sheet).toBeVisible();
    const box = (await sheet.boundingBox())!;
    expect(box.x).toBe(0);
    expect(box.width).toBe(390);
    expect(Math.round(box.y + box.height)).toBe(844);
    const submit = (await sheet.getByRole("button", { name: "Add to plan" }).boundingBox())!;
    expect(submit.height).toBeGreaterThanOrEqual(44);
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);

    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/scenarios/plan")), sheet.getByRole("button", { name: "Add to plan" }).click()]);
    await expect(page.getByTestId("undo-notice")).toContainText("Added A car to the plan");
  });
});
