import { test, expect, type Page } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #2168: plain text links read in the palette link color, not the browser default blue.

const PAGES = ["/api/about", "/first-run", "/first-run/connect"];

async function contentLinkColors(page: Page) {
  return page.evaluate(() => {
    const token = document.createElement("span");
    token.style.color = "var(--link-color)";
    document.body.appendChild(token);
    const expected = getComputedStyle(token).color;
    token.remove();
    const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter((a) => !a.className && !a.closest("nav, header, button, [role=button], [data-testid^=nav]"))
      .filter((a) => a.getClientRects().length > 0)
      .map((a) => ({ text: a.textContent?.trim().slice(0, 40), color: getComputedStyle(a).color, line: getComputedStyle(a).textDecorationLine }));
    return { expected, links };
  });
}

for (const path of PAGES) {
  test(`plain content links on ${path} use --link-color and stay underlined`, async ({ page }) => {
    await seedOnboardedHousehold(page);
    await page.goto(path);
    const { expected, links } = await contentLinkColors(page);
    for (const link of links) {
      expect(link.color, link.text).toBe(expected);
      expect(link.line, link.text).toContain("underline");
    }
  });
}

test("About has at least one plain content link to check", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/api/about");
  const { expected, links } = await contentLinkColors(page);
  expect(links.length).toBeGreaterThan(0);
  expect(expected).not.toBe("rgb(0, 0, 238)");
});
