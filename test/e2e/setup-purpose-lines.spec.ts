import { test, expect } from "./fixtures";
import { PURPOSE_LINES, type PurposeLineId } from "../../src/models/PurposeLines";

// These pages open on an answer card instead of a purpose line (#2477, #2469).
const ANSWER_FIRST: Record<string, string[]> = { categories: ["categories-answer"], accounts: ["accounts-answer", "accounts-first"] };

test.describe("Setup purpose lines (#2298)", () => {
  // First run needs the worker's untouched database, so it runs before the Setup walk.
  test.describe.configure({ mode: "serial" });

  test("the first-run connect screen opens with its purpose line", async ({ page }) => {
    await page.goto("/first-run/connect");
    await expect(page.getByTestId("purpose-line")).toHaveText(PURPOSE_LINES["first-run-connect"]);
  });

  test("the Setup hub and every page it links to open with one purpose line", async ({ page }) => {
    await page.goto("/api/setup");
    await expect(page.getByTestId("purpose-line")).toHaveText(PURPOSE_LINES.setup);

    const links = await page
      .locator('[data-testid^="setup-link-"]')
      .evaluateAll((els) =>
        els.map((el) => ({
          id: (el.getAttribute("data-testid") ?? "").replace("setup-link-", ""),
          href: el.getAttribute("href") ?? "",
        })),
      );
    expect(links.length).toBeGreaterThan(0);

    for (const { id, href } of links) {
      await page.goto(href);
      const line = page.getByTestId("purpose-line");
      if (ANSWER_FIRST[id]) {
        const answer = ANSWER_FIRST[id].map((testId) => page.getByTestId(testId)).reduce((either, next) => either.or(next));
        await expect(answer, `${id} (${href}) opens on its answer`).toBeVisible();
        await expect(line).toHaveCount(0);
        continue;
      }
      await expect(line, `${id} (${href}) has a purpose line`).toHaveCount(1);
      await expect(line).toHaveText(PURPOSE_LINES[id as PurposeLineId]);
    }
  });
});
