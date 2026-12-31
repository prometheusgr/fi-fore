import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import type { AppWindow } from "./helpers/browser-globals";
import { createTransaction, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2689: Ask about it on a mystery charge opens a mail draft and notes the charge, which stays in Needs Review.
const MONTH = getPreviousMonth();

// The mail app is the OS's: record the link the controller hands over instead of leaving the page.
async function recordDrafts(page: Page) {
  await page.evaluate(() => {
    const w = window as AppWindow;
    w.__askDrafts = [];
    w.AskAboutController!.openDraft = (url: string) => w.__askDrafts!.push(url);
  });
}

const drafts = (page: Page) => page.evaluate(() => (window as AppWindow).__askDrafts ?? []);

async function seed(page: Page) {
  const stamp = Date.now();
  await seedOnboardedHousehold(page);
  const venmo = await createTransaction(page, { date: `${MONTH}-18`, description: `Venmo ${stamp}`, amount: -75 });
  const square = await createTransaction(page, { date: `${MONTH}-19`, description: `Square ${stamp}`, amount: -12.5 });
  await page.goto(`/days?month=${MONTH}&tab=review`);
  await page.waitForLoadState("networkidle");
  await recordDrafts(page);
  const row = (id: number) => page.locator(`[data-testid="txn-row"][data-surface="needs-review"][data-transaction-id="${id}"]`);
  return { stamp, venmo: row(venmo.id), square: row(square.id) };
}

async function openAsk(row: ReturnType<Page["locator"]>) {
  await row.getByTestId("row-other").click();
  await row.getByRole("menuitem", { name: "Ask about it" }).click();
  const form = row.getByRole("form", { name: "Ask about this charge" });
  await expect(form).toBeVisible();
  return form;
}

test.describe("Ask about it (#2689)", () => {
  test("opens a prefilled draft to the address, notes the charge, and the charge stays in Needs Review", async ({ page }) => {
    const { stamp, venmo } = await seed(page);
    const form = await openAsk(venmo);

    const to = form.getByLabel("Who to ask");
    await expect(to).toBeFocused();
    await expect(form.getByLabel("Message")).toHaveValue(new RegExp(`^Hey, there's a \\$75\\.00 Venmo ${stamp} charge on \\w{3} 18\\.`));
    await to.fill("partner@example.com");
    await form.getByLabel("Message").fill("What was the Venmo for?");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/ask") && r.request().method() === "POST"),
      form.getByRole("button", { name: "Open mail draft" }).click(),
    ]);

    await expect.poll(() => drafts(page)).toEqual([
      `mailto:partner@example.com?subject=${encodeURIComponent(`Question about a $75.00 Venmo ${stamp} charge`)}&body=${encodeURIComponent("What was the Venmo for?")}`,
    ]);
    await expect(venmo.locator('[data-fact="note"]')).toContainText(/Asked partner@example\.com on \d{4}-\d{2}-\d{2}/);
    await expect(venmo.getByRole("form")).toHaveCount(0);
    await expect(venmo.locator('[data-action="mark-row-reviewed"]')).toHaveCount(1);
  });

  test("remembers the address for the next charge", async ({ page }) => {
    const { venmo, square } = await seed(page);
    const first = await openAsk(venmo);
    await first.getByLabel("Who to ask").fill("partner@example.com");
    await first.getByRole("button", { name: "Open mail draft" }).click();
    await expect(venmo.locator('[data-fact="note"]')).toBeVisible();

    const second = await openAsk(square);
    await expect(second.getByLabel("Who to ask")).toHaveValue("partner@example.com");
  });

  test("refuses a list of addresses in the form and opens no draft", async ({ page }) => {
    const { venmo } = await seed(page);
    const form = await openAsk(venmo);
    await form.getByLabel("Who to ask").fill("a@x.example, b@y.example");
    await form.getByRole("button", { name: "Open mail draft" }).click();

    await expect(form.getByRole("alert")).toHaveText("Couldn't open the draft: Enter one email address, like partner@example.com.");
    expect(await drafts(page)).toEqual([]);
    await expect(venmo.locator('[data-fact="note"]')).toHaveCount(0);
  });

  test("Cancel and Escape close the form and give focus back to Other", async ({ page }) => {
    const { venmo } = await seed(page);
    let form = await openAsk(venmo);
    await expect(venmo.locator(".txn-row-actions")).toBeHidden();
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(venmo.getByRole("form")).toHaveCount(0);
    await expect(venmo.getByTestId("row-other")).toBeFocused();

    form = await openAsk(venmo);
    await form.getByLabel("Message").press("Escape");
    await expect(venmo.getByRole("form")).toHaveCount(0);
    await expect(venmo.getByTestId("row-other")).toBeFocused();
  });
});

// #2689: public/ask-about-controller.js follows the controller lifecycle (AGENTS.md).
test.describe("Ask about it controller lifecycle (#2689)", () => {
  test("no inline handlers; data-action hooks only", async ({ page }) => {
    const { venmo } = await seed(page);
    const form = await openAsk(venmo);
    await expect(form.locator("[onclick], [onchange], [onsubmit]")).toHaveCount(0);
    await expect(venmo.getByRole("menuitem", { name: "Ask about it", includeHidden: true })).toHaveAttribute("data-action", "ask-about-open");
  });

  test("a repeated init and an htmx swap bind once: one click opens one form and one send posts once", async ({ page }) => {
    const { venmo } = await seed(page);
    await page.evaluate(() => {
      const w = window as AppWindow;
      w.AskAboutController!.init();
      w.AskAboutController!.init();
      document.dispatchEvent(new CustomEvent("htmx:afterSwap"));
    });
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/ask")) posts.push(r.url());
    });
    const form = await openAsk(venmo);
    await expect(venmo.getByTestId("ask-about-form")).toHaveCount(1);
    await form.getByLabel("Who to ask").fill("partner@example.com");
    await form.getByRole("button", { name: "Open mail draft" }).click();
    await expect(venmo.locator('[data-fact="note"]')).toBeVisible();
    expect(posts).toHaveLength(1);
    expect(await drafts(page)).toHaveLength(1);
  });

  test("a second open while the form loads adds no second form", async ({ page }) => {
    const { venmo } = await seed(page);
    const id = await venmo.getAttribute("data-transaction-id");
    await page.evaluate(async (transactionId) => {
      const row = document.querySelector(`[data-testid="txn-row"][data-transaction-id="${transactionId}"]`) as HTMLElement;
      const controller = (window as AppWindow).AskAboutController!;
      await Promise.all([controller.open(row), controller.open(row)]);
    }, id);
    await expect(venmo.getByTestId("ask-about-form")).toHaveCount(1);
  });

  test("still opens after Needs review re-renders by htmx", async ({ page }) => {
    const { venmo } = await seed(page);
    const before = await venmo.elementHandle();
    await page.evaluate(() => (window as AppWindow).ReconciliationController.reloadView());
    await expect.poll(() => before!.evaluate((el) => el.isConnected)).toBe(false);
    await openAsk(venmo);
  });
});
