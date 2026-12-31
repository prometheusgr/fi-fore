import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";
import { createCategory } from "./helpers/test-data";
import { csvFile, importFileFor, seedImportAccount } from "./helpers/import";

// #769, #2473, #2480: the notice's "N need a category" opens Categories' To sort over the imported days.
test.describe("Import notice links to To sort (#769, #2480)", () => {
  test("a CSV without categories counts the rows and links to To sort over the imported days", async ({ page }) => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const accountName = await seedImportAccount(page, "Need Category", "cash");
    await importFileFor(page, accountName, csvFile(["Date,Description,Amount", `2025-10-13,"Mystery A ${stamp}",-4.5`, `2025-10-02,"Mystery B ${stamp}",-62.1`]));

    const link = page.getByTestId("uncategorized-merchants-link");
    await expect(link).toHaveText("2 need a category");
    await expect(link).toHaveAttribute("hx-get", /\/api\/categories\?show=to-sort&dateFrom=2025-10-02&dateTo=2025-10-13/);

    await withHtmxSwap(page, () => link.click());
    await expect(page).toHaveURL(/show=to-sort/);
    await expect(page.getByTestId("to-sort-row")).toHaveCount(2);
    await expect(page.getByTestId("to-sort-name").filter({ hasText: "Mystery A" })).toBeVisible();
    await expect(page.getByTestId("to-sort-name").filter({ hasText: "Mystery B" })).toBeVisible();
  });

  test("a CSV with a category on every row shows no link", async ({ page }) => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const accountName = await seedImportAccount(page, "Need Category", "cash");
    await importFileFor(
      page,
      accountName,
      csvFile(["Date,Description,Category,Amount", `2025-10-13,"Coffee ${stamp}","Espresso ${stamp}",-4.5`, `2025-10-12,"Clay ${stamp}","Pottery ${stamp}",-62.1`]),
    );

    await expect(page.getByTestId("import-result-notice")).toContainText(`2 added to ${accountName}`);
    await expect(page.getByTestId("uncategorized-merchants-link")).toHaveCount(0);
    await expect(page.getByTestId("import-result-notice")).not.toContainText("category");
  });

  test("a row under an existing category with no bucket is not counted or listed (#893)", async ({ page }) => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const accountName = await seedImportAccount(page, "Need Category", "cash");
    const unmapped = `Unmapped ${stamp}`;
    await createCategory(page, unmapped);
    await importFileFor(page, accountName, csvFile(["Date,Description,Category,Amount", `2025-10-13,"Filed Shop","${unmapped}",-4.5`, `2025-10-02,"Bare Shop",,-62.1`]));

    const link = page.getByTestId("uncategorized-merchants-link");
    await expect(link).toHaveText("1 needs a category");
    await withHtmxSwap(page, () => link.click());
    await expect(page.getByTestId("to-sort-row")).toHaveCount(1);
    await expect(page.getByTestId("to-sort-name")).toHaveText("Bare Shop");
  });
});
