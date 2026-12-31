import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { seedV1Categories } from "./helpers/starterOfferSeed";

// #936: the Categories notice and preview modal for an existing household (spec: docs/EXISTING_HOUSEHOLD_STARTER_OFFER.md).
// Apply and Keep come from #934; the tests that press them need that merged.

interface Plan {
  lines: { key: string; kind: string }[];
  noticeCount: number;
}

async function fetchPlan(page: Page): Promise<Plan> {
  const response = await page.request.get("/api/categories/starter-offer");
  return (await response.json()).data;
}

async function openCategories(page: Page, baseURL: string) {
  await page.goto(`${baseURL}/api/categories?show=all`);
  await expect(page.getByTestId("page-name")).toHaveText("Categories");
}

const categoryRow = (page: Page, name: string) => page.locator(`[data-category-name="${name}"]`).first();

// The group a row sits in names its parent's path (#2477).
const groupTitleOf = (page: Page, name: string) =>
  page.locator(`[data-testid="category-row"][data-category-name="${name}"]`).locator("xpath=ancestor::details[1]").locator(".category-group-title").innerText();

async function openReview(page: Page) {
  await page.getByTestId("starter-offer-review").click();
  await expect(page.getByTestId("starter-offer-modal")).toBeVisible();
}

const line = (page: Page, key: string) => page.locator(`[data-testid="starter-offer-line"][data-line-key="${key}"]`);

test.describe("Starter offer on Categories (#936)", () => {
  test("a household on the current tree never sees the notice", async ({ page, workerBaseURL }) => {
    await openCategories(page, workerBaseURL);

    await expect(page.getByTestId("starter-offer-notice")).toHaveCount(0);
    await expect(page.getByTestId("starter-offer-review")).toHaveCount(0);
  });

  test.describe("a v1-shaped household", () => {
    test.beforeEach(async ({ page, workerBaseURL, workerDbPath }) => {
      await seedV1Categories(workerDbPath);
      await openCategories(page, workerBaseURL);
    });

    test("shows one notice that counts what can move and what is new", async ({ page }) => {
      const plan = await fetchPlan(page);
      const additions = plan.lines.filter((l) => l.kind === "add").length;
      const notice = page.getByTestId("starter-offer-notice");

      await expect(notice).toBeVisible();
      await expect(notice).toContainText("Starter categories have a new layout.");
      await expect(notice).toContainText(
        `${plan.noticeCount} of your categories can move under Home, Food, Medical and more, and ${additions} new ones are available. Nothing changes until you choose.`,
      );
      await expect(page.getByTestId("starter-offer-modal")).toBeHidden();
    });

    test("Review lists rename and move lines checked and additions unchecked, with what follows", async ({ page }) => {
      const plan = await fetchPlan(page);
      const renames = plan.lines.filter((l) => l.kind !== "add");
      await openReview(page);

      await expect(page.getByTestId("starter-offer-group-rename")).toBeChecked();
      await expect(page.getByTestId("starter-offer-group-add")).not.toBeChecked();
      await expect(page.getByTestId("starter-offer-apply")).toHaveText(`Apply ${renames.length} changes`);
      await expect(line(page, "home mortgage").getByRole("checkbox")).toBeChecked();
      await expect(line(page, "hoa").getByRole("checkbox")).not.toBeChecked();
      await expect(line(page, "home mortgage")).toContainText("Mortgages → Home › Home Mortgage");
      await expect(line(page, "home mortgage").getByTestId("starter-offer-follows")).toContainText("1 transaction follows it");
      await expect(line(page, "rent").getByTestId("starter-offer-follows")).toContainText("stays filed the same; only its place moves");
      await expect(page.getByTestId("starter-offer-skipped")).toContainText("Child/Dependent");
      await expect(page.getByTestId("starter-offer-modal")).toContainText("Lines you leave unchecked are not offered again.");
    });

    test("a mixed group shows the mixed state and the count follows the checks", async ({ page }) => {
      const plan = await fetchPlan(page);
      const renames = plan.lines.filter((l) => l.kind !== "add").length;
      await openReview(page);

      await line(page, "rent").getByRole("checkbox").uncheck();

      await expect(page.getByTestId("starter-offer-group-rename")).toHaveJSProperty("indeterminate", true);
      await expect(page.getByTestId("starter-offer-apply")).toHaveText(`Apply ${renames - 1} changes`);

      await line(page, "hoa").getByRole("checkbox").check();
      await expect(page.getByTestId("starter-offer-apply")).toHaveText(`Apply ${renames} changes`);
    });

    test("Apply is disabled with its reason when nothing is checked", async ({ page }) => {
      await openReview(page);

      await page.getByTestId("starter-offer-group-rename").uncheck();

      await expect(page.getByTestId("starter-offer-apply")).toBeDisabled();
      await expect(page.getByTestId("starter-offer-apply")).toHaveText("Apply 0 changes");
      await expect(page.getByTestId("starter-offer-apply-disabled-reason")).toHaveText("Select at least one change");

      await page.getByTestId("starter-offer-group-add").check();
      await expect(page.getByTestId("starter-offer-apply")).toBeEnabled();
      await expect(page.getByTestId("starter-offer-apply-disabled-reason")).toBeHidden();
    });

    test("closing the modal changes nothing and leaves the notice", async ({ page }) => {
      await openReview(page);

      await page.getByRole("button", { name: "Cancel" }).click();

      await expect(page.getByTestId("starter-offer-modal")).toBeHidden();
      await expect(page.getByTestId("starter-offer-notice")).toBeVisible();
      await page.reload();
      await expect(page.getByTestId("starter-offer-notice")).toBeVisible();
    });

    test("Apply makes the checked lines, shows the result, and the notice is gone", async ({ page }) => {
      await openReview(page);

      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/starter-offer/apply") && r.request().method() === "POST"),
        page.getByTestId("starter-offer-apply").click(),
      ]);

      await expect(page.getByTestId("starter-offer-modal")).toBeHidden();
      await expect(page.getByTestId("starter-offer-result")).toHaveClass(/alert-success/);
      await expect(page.getByTestId("starter-offer-result")).toContainText("Updated");
      await expect(categoryRow(page, "Home Mortgage")).toBeVisible();
      await expect(page.getByTestId("starter-offer-notice")).toHaveCount(0);
      await page.reload();
      await expect(page.getByTestId("starter-offer-notice")).toHaveCount(0);
    });

    test("an unchecked line is left as it was", async ({ page }) => {
      await openReview(page);
      await line(page, "rent").getByRole("checkbox").uncheck();

      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/starter-offer/apply") && r.request().method() === "POST"),
        page.getByTestId("starter-offer-apply").click(),
      ]);

      await expect(page.getByTestId("starter-offer-result")).toBeVisible();
      await expect(categoryRow(page, "Home Mortgage")).toHaveCount(1);
      await expect(categoryRow(page, "Rent")).toHaveCount(1);
      expect(await groupTitleOf(page, "Rent")).not.toContain("Home");
    });

    test("Keep removes the notice and Review is not offered again", async ({ page }) => {
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/starter-offer/keep") && r.request().method() === "POST"),
        page.getByTestId("starter-offer-keep").click(),
      ]);

      await expect(page.getByTestId("starter-offer-notice")).toHaveCount(0);
      await page.reload();
      await expect(page.getByTestId("starter-offer-notice")).toHaveCount(0);
      await expect(page.getByTestId("starter-offer-review")).toHaveCount(0);
      await expect(categoryRow(page, "Mortgages")).toBeVisible();
    });

    test("at phone width Apply stays pinned in view over a long list", async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 667 });
      await openReview(page);

      const apply = page.getByTestId("starter-offer-apply");
      await expect(apply).toBeInViewport({ ratio: 1 });
      await page.getByTestId("starter-offer-modal").evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(apply).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId("starter-offer-apply-disabled-reason")).toBeHidden();
    });
  });
});
