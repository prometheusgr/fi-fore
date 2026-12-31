import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

const FAMILY = "Atkinson Hyperlegible Next";
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

test.describe("App typeface (#2344)", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
  });

  test("text, the wordmark included, renders in the bundled font with no request off the machine", async ({ page }) => {
    const foreign: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (/^https?:/.test(url) && !LOCAL_HOSTS.includes(new URL(url).hostname)) foreign.push(url);
    });

    await page.goto("/days");
    await page.evaluate(() => document.fonts.ready);

    const wordmark = page.getByTestId("nav-bar").getByText("fi-fore", { exact: true });
    expect(await wordmark.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(new RegExp(`^"?${FAMILY}"?,`));
    expect(await page.locator("body").evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(new RegExp(`^"?${FAMILY}"?,`));
    expect(await page.getByRole("button").first().evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(new RegExp(`^"?${FAMILY}"?,`));
    expect(await page.evaluate((family) => document.fonts.check(`16px "${family}"`, "Il1O0"), FAMILY)).toBe(true);
    expect(await page.evaluate(() => [...document.fonts].some((face) => face.family.includes("Atkinson") && face.status === "loaded"))).toBe(true);
    expect(foreign).toEqual([]);
  });

  test("figures are tabular, so a column of 1s is as wide as a column of 8s", async ({ page }) => {
    await page.goto("/days");
    await page.evaluate(() => document.fonts.ready);

    const widths = await page.evaluate(() =>
      ["1111", "8888"].map((digits) => {
        const probe = document.createElement("span");
        probe.textContent = digits;
        document.body.append(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return width;
      }),
    );

    expect(widths[0]).toBeCloseTo(widths[1], 1);
  });

  test("charts label their axes in the app font", async ({ page }) => {
    await page.goto("/days");

    await expect.poll(() => page.evaluate(() => (window as unknown as { Chart?: { defaults: { font: { family: string } } } }).Chart?.defaults.font.family ?? "")).toMatch(new RegExp(`^'?${FAMILY}'?,`));
  });
});
