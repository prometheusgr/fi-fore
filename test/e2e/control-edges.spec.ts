import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createCategory, createForecast, createTransaction, getCurrentMonth, getPreviousMonth, seedOnboardedHousehold } from "./helpers/test-data";

// #2358: every form control's boundary reads at 3:1 against what sits behind it, on cards and on the page ground.

const NON_TEXT_MINIMUM = 3;
const CONTROLS = [
  'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="range"]):not([type="color"])',
  "select",
  "textarea",
  "button.period-chip",
  '.period-step:not([aria-disabled="true"])',
  ".page-btn",
  ".year-chip-show",
  ".segmented .segment",
  ".collapse-controls button",
  ".view-toggle",
  ".scenario-toggle",
  ".month-option",
].join(", ");

interface EdgeReport {
  control: string;
  ratio: number;
}

// The weaker of a control's fill and its edge against the opaque colour behind it; a 3:1 fill needs no edge.
async function weakEdges(page: Page): Promise<EdgeReport[]> {
  return page.evaluate(
    ({ selector, minimum }) => {
      const rgb = (value: string): number[] | null => {
        const parts = value.match(/rgba?\(([^)]+)\)/)?.[1].split(/[,\s/]+/).filter(Boolean).map(Number);
        if (!parts || (parts.length > 3 && parts[3] < 1)) return null;
        return parts.slice(0, 3);
      };
      const luminance = ([r, g, b]: number[]) => {
        const [lr, lg, lb] = [r, g, b].map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
      };
      const contrast = (a: number[], b: number[]) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };
      const behind = (el: Element): number[] => {
        for (let node = el.parentElement; node; node = node.parentElement) {
          const color = rgb(getComputedStyle(node).backgroundColor);
          if (color) return color;
        }
        return [255, 255, 255];
      };
      const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${[...el.classList].join(".")}`;
      return [...document.querySelectorAll(selector)]
        .filter((el) => el.checkVisibility() && !(el as HTMLInputElement).disabled)
        .flatMap((el) => {
          const style = getComputedStyle(el);
          const back = behind(el);
          const fill = rgb(style.backgroundColor);
          if (fill && contrast(fill, back) >= minimum) return [];
          const edge = style.borderTopStyle !== "none" && parseFloat(style.borderTopWidth) > 0 ? rgb(style.borderTopColor) : null;
          const ratio = edge ? contrast(edge, back) : 0;
          return ratio >= minimum ? [] : [{ control: describe(el), ratio: Math.round(ratio * 100) / 100 }];
        });
    },
    { selector: CONTROLS, minimum: NON_TEXT_MINIMUM },
  );
}

async function borderColorsOnHover(control: Locator): Promise<{ resting: string; hovered: string }> {
  const resting = await control.evaluate((el) => getComputedStyle(el).borderTopColor);
  await control.hover();
  await expect(control).not.toHaveCSS("border-top-color", resting);
  const hovered = await control.evaluate((el) => getComputedStyle(el).borderTopColor);
  return { resting, hovered };
}

test.describe("Form control edges (#2358)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await createTransaction(page, { date: `${getPreviousMonth()}-10`, description: "Last month coffee", amount: -4 });
    await createTransaction(page, { date: `${getCurrentMonth()}-02`, description: "This month coffee", amount: -5 });
    // A monthly plan item gives Years a projection and Plan items a table to group.
    const category = `E2E-Edges-${Date.now()}`;
    await createCategory(page, category);
    await createForecast(page, { category, amount: -40, frequency: "monthly", target_month: getCurrentMonth(), notes: "Gym" });
  });

  for (const [name, url, ready] of [
    ["Days period row", "/days", "button.period-chip"],
    ["Transactions filters and pager", "/api/transactions?limit=1", ".page-btn:not(.active)"],
    ["Year assumption chips", "/years", ".year-chip-show"],
    ["Plan items filters and Group by", "/api/forecasts", '[data-testid="plan-group-by"]'],
  ]) {
    test(`${name} draws every control edge at 3:1`, async ({ page }) => {
      await page.goto(url);
      await expect(page.locator(ready).first()).toBeVisible();
      expect(await weakEdges(page)).toEqual([]);
    });
  }

  test("the selected Group by segment draws a 1px --accent-hover edge", async ({ page }) => {
    await page.goto("/api/forecasts");
    const selected = page.getByTestId("plan-group-by").locator('[aria-pressed="true"]');
    await expect(selected).toHaveCSS("border-top-color", "rgb(21, 101, 192)");
    await expect(selected).toHaveCSS("border-top-width", "1px");
  });

  test("hovering a period step moves its edge from --border-strong to --accent", async ({ page }) => {
    await page.goto("/days");
    const step = page.locator('.period-step:not([aria-disabled="true"])').first();
    const { resting, hovered } = await borderColorsOnHover(step);
    expect(resting).toBe("rgb(125, 134, 147)");
    expect(hovered).toBe("rgb(25, 118, 210)");
  });
});
