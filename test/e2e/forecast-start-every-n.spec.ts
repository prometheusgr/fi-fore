import { test, expect } from "./fixtures";
import { createCategory, createTransaction, getCurrentMonth, getPreviousMonth } from "./helpers/test-data";

// An every-N-months bill's suggested first month walks back by its own interval (#1532).

test("an every-2-months bill suggests the oldest month of its every-other-month run", async ({ page }) => {
  const category = `E2E-StartN-${Date.now()}`;
  const description = `Water Co ${Date.now()}`;
  const current = getCurrentMonth();
  const twoAgo = getPreviousMonth(getPreviousMonth(current));
  const fourAgo = getPreviousMonth(getPreviousMonth(twoAgo));
  await createCategory(page, category);
  for (const month of [fourAgo, twoAgo, current]) {
    await createTransaction(page, { date: `${month}-03`, description, amount: -80, category });
  }

  await page.goto(`/api/forecasts?applies=${current}`);
  await page.getByTestId("plan-add").click();
  const modal = page.getByTestId("forecast-modal");
  await modal.getByLabel("Category *").selectOption(category);
  await modal.getByLabel("Transaction matching text").fill(description);
  await modal.getByLabel("Frequency *").selectOption({ label: "Every few months" });
  await modal.getByLabel("Repeats every (months) *").fill("2");
  await Promise.all([
    page.waitForResponse((resp) => resp.url().includes("/api/forecast/start-suggestion") && resp.url().includes("interval_months=2")),
    modal.getByLabel("Amount *").fill("-80").then(() => modal.getByLabel("Amount *").blur()),
  ]);

  await expect(modal.getByLabel("First month *")).toHaveValue(fourAgo);
  const evidence = modal.getByTestId("forecast-start-evidence");
  await expect(evidence.getByRole("listitem")).toHaveCount(3);
});
