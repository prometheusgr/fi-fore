import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { DESCRIPTOR, TAGLINE } from "../../src/models/Brand";

// #1867: About carries the way to ask, and why we ask instead of watch.

test("About shows the license and links to What leaves this machine (#1457)", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/api/about");

  await expect(page.getByTestId("about-license")).toContainText("AGPL-3.0");
  await page.getByTestId("about-what-leaves").click();
  await expect(page).toHaveURL(/\/api\/what-leaves$/);
});

test("Setup links to About, which offers the request mail and says why we ask", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/api/setup");
  await page.getByRole("link", { name: "About", exact: true }).click();

  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  const link = page.getByRole("link", { name: "Request a feature or report a problem" });
  await expect(link).toHaveAttribute("href", /^mailto:alex@fi-fore\.com\?subject=/);
  await expect(page.getByTestId("ask-why")).toContainText("doesn't watch what you do");
  await expect(page.getByTestId("ask-why")).toContainText("helps decide what we work on next");
  await expect(page.getByTestId("ask-why")).not.toContainText("police");
});

test("Every value on About links to a screen that resolves (#1790)", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/api/about");

  const rows = page.getByTestId("about-value");
  await expect(rows).toHaveCount(7);
  const links = page.getByTestId("about-value-proof");
  const hrefs = await links.evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
  expect(hrefs.length).toBeGreaterThanOrEqual(6);
  for (const href of hrefs.filter((h) => !h.startsWith("#"))) {
    const response = await page.request.get(href);
    expect(response.status(), href).toBe(200);
  }
  for (const href of hrefs.filter((h) => h.startsWith("#"))) {
    await expect(page.locator(href)).toBeVisible();
  }
  await expect(page.getByTestId("about-value-open")).toHaveCount(7 - hrefs.length);
});

test("Ask us in the sidebar opens About at the Ask us card, and the copyright sits under the version (#2622)", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/home");
  await page.getByTestId("nav-bar").getByTestId("nav-more-toggle").click();
  await page.getByTestId("nav-bar").getByTestId("nav-more-menu").getByRole("link", { name: "Ask us" }).click();

  await expect(page).toHaveURL(/\/api\/about#ask-us$/);
  await expect(page.getByTestId("ask-us")).toBeInViewport();
  await expect(page.getByTestId("about-copyright")).toHaveText("© 2026 fi-fore");
});

test("Ask us sits in the phone More menu (#2622)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedOnboardedHousehold(page);
  await page.goto("/home");
  const bar = page.getByTestId("nav-bottom-bar");
  await bar.getByTestId("nav-more-toggle").click();
  await bar.getByTestId("nav-more-menu").getByRole("link", { name: "Ask us" }).click();

  await expect(page).toHaveURL(/\/api\/about#ask-us$/);
  await expect(page.getByTestId("ask-us")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("About opens with the tagline and the descriptor that explains 50/30/20 (#2170)", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/api/about");

  await expect(page.getByTestId("about-tagline")).toHaveText(TAGLINE);
  await expect(page.getByTestId("brand-descriptor")).toHaveText(DESCRIPTOR);
});
