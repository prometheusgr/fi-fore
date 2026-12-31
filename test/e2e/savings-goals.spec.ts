import type { Page } from "@playwright/test";
import { planRow } from "./helpers/planItems";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { getCurrentMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2301: a goal (name, amount, month) becomes a monthly Savings plan item, with its progress; edit asks before restating, delete asks about the plan item.

function monthsAhead(count: number): string {
  const [year, month] = getCurrentMonth().split("-").map(Number);
  const date = new Date(year, month - 1 + count, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(year, number - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

const target = monthsAhead(11);

async function openGoals(page: Page): Promise<void> {
  await seedOnboardedHousehold(page);
  await page.goto("/api/forecasts");
  await page.getByRole("button", { name: "More for Plan items" }).click();
  await Promise.all([page.waitForURL("**/api/forecasts/goals"), page.getByTestId("savings-goals-link").click()]);
  await expect(page.getByRole("heading", { level: 1, name: "Savings goals" })).toBeVisible();
}

async function addGoal(page: Page, name: string, amount: string): Promise<void> {
  await page.getByTestId("goal-add-toggle").click();
  const form = page.getByTestId("goal-add-form");
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Amount").fill(amount);
  await form.getByLabel("By").fill(target);
  await expect(form.getByTestId("goal-preview")).toContainText("a month for 12 months");
  await withHtmxSwap(page, () => form.getByTestId("goal-add-submit").click());
}

const goal = (page: Page, name: string) => page.getByTestId("goal").filter({ hasText: name });

test.describe("Savings goals (#2301)", () => {
  test("shows the monthly amount before saving, then the goal's progress and its plan item", async ({ page }) => {
    await openGoals(page);
    await expect(page.getByTestId("goals-empty")).toBeVisible();

    await page.getByTestId("goal-add-toggle").click();
    const form = page.getByTestId("goal-add-form");
    await expect(page.getByTestId("goal-add-toggle")).toHaveAttribute("aria-expanded", "true");
    await form.getByLabel("Name").fill("Trip to Japan");
    await form.getByLabel("Amount").fill("1200");
    await form.getByLabel("By").fill(target);
    await expect(form.getByTestId("goal-preview")).toHaveText(`$100.00 a month for 12 months, ${monthLabel(getCurrentMonth())} to ${monthLabel(target)}.`);
    await withHtmxSwap(page, () => form.getByTestId("goal-add-submit").click());

    const card = goal(page, "Trip to Japan");
    await expect(card.getByTestId("goal-saved")).toHaveText("$0");
    await expect(card.getByTestId("goal-left")).toHaveText("$1,200");
    await expect(card.getByTestId("goal-left")).toHaveAttribute("title", "$1,200.00");
    await expect(card.getByTestId("goal-monthly")).toHaveText("$100.00 a month");
    await expect(form.getByTestId("goal-edit-submit")).toBeHidden();
    await expect(card.getByTestId("goal-reached")).toHaveText(monthLabel(target));
    await expect(page.getByTestId("goal-add-form")).toBeHidden();

    await page.goto("/api/forecasts");
    await expect(planRow(page, "Trip to Japan")).toContainText("-$100.00");
  });

  test("a new amount shows the restated monthly amount and updates the plan item once confirmed", async ({ page }) => {
    await openGoals(page);
    await addGoal(page, "New car", "1200");

    const card = goal(page, "New car");
    await card.getByRole("button", { name: "Edit New car" }).click();
    const form = card.getByTestId("goal-edit-form");
    await form.getByLabel("Amount").fill("2400");
    await expect(form.getByTestId("goal-preview")).toContainText("$200.00 a month");
    await withHtmxSwap(page, () => form.getByTestId("goal-edit-submit").click());
    await expect(form.getByTestId("goal-restated-monthly")).toHaveText("$100.00 → $200.00");
    await expect(card.getByTestId("goal-monthly")).toHaveText("$100.00 a month");

    await withHtmxSwap(page, () => form.getByTestId("goal-confirm-update").click());
    await expect(goal(page, "New car").getByTestId("goal-monthly")).toHaveText("$200.00 a month");
    await expect(goal(page, "New car").getByTestId("goal-left")).toHaveText("$2,400");
  });

  test("delete keeps the plan item or removes it with the goal", async ({ page }) => {
    await openGoals(page);
    await addGoal(page, "Down payment", "1200");
    await addGoal(page, "Baby fund", "1200");

    await goal(page, "Down payment").getByRole("button", { name: "Delete Down payment" }).click();
    const dialog = page.getByTestId("goal-delete-dialog");
    await expect(dialog).toBeVisible();
    await withHtmxSwap(page, () => dialog.getByTestId("goal-delete-keep").click());
    await expect(goal(page, "Down payment")).toHaveCount(0);

    await goal(page, "Baby fund").getByRole("button", { name: "Delete Baby fund" }).click();
    await withHtmxSwap(page, () => dialog.getByTestId("goal-delete-remove").click());
    await expect(page.getByTestId("goals-empty")).toBeVisible();

    await page.goto("/api/forecasts");
    await expect(planRow(page, "Down payment")).toHaveCount(1);
    await expect(planRow(page, "Baby fund")).toHaveCount(0);
  });

  test("the page has no inline handlers", async ({ page }) => {
    await openGoals(page);
    await expect(page.locator("[data-controller='savings-goals'] [onclick], [data-controller='savings-goals'] [onchange]")).toHaveCount(0);
  });
});
