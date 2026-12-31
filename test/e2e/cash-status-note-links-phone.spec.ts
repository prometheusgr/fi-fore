import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { withHtmxSwap } from "./helpers/htmx";
import { openSampleFromSetup } from "./helpers/sample";

// #2001: the links in Cash Status's note lines have a 44px tap area on a phone.

const NOTE_LINKS = [
  ".cash-freshness a",
  ".cash-gap a",
  ".overdue-plan-items a",
  ".cash-notes-more summary",
].join(", ");

async function openSampleCashStatus(page: import("@playwright/test").Page) {
  await seedOnboardedHousehold(page);
  await openSampleFromSetup(page);
  await withHtmxSwap(page, () => page.getByTestId("days-tab-cash").click());
  await page.getByTestId("cash-notes-more").locator("summary").click();
}

async function shortTargets(page: import("@playwright/test").Page): Promise<string[]> {
  return page.locator(NOTE_LINKS).evaluateAll((els) =>
    els.map((el) => ({ text: el.textContent ?? "", height: el.getBoundingClientRect().height })).filter((box) => box.height < 44).map((box) => `${box.text.trim()} ${box.height}px`),
  );
}

test.describe("Cash Status note links on a phone (#2001)", () => {
  test("every note link and the more-notes summary is at least 44px high", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSampleCashStatus(page);

    expect(await page.locator(NOTE_LINKS).count()).toBeGreaterThan(3);
    expect(await shortTargets(page)).toEqual([]);
  });

  test("on a desktop the lines stay compact", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSampleCashStatus(page);

    expect((await shortTargets(page)).length).toBeGreaterThan(0);
  });
});
