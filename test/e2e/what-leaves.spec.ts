import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";

// #1455: Setup › What leaves this machine lists every outbound destination.

test("Setup links to What leaves this machine, which names the update check and the tier", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/api/setup");
  await page.getByRole("link", { name: "What leaves this machine" }).click();

  await expect(page.getByRole("heading", { name: "What leaves this machine" })).toBeVisible();
  await expect(page.getByTestId("privacy-tier")).toContainText("Can't read it");
  await expect(page.getByTestId("destination-update-check")).toContainText("no household data");
  await expect(page.getByTestId("destination-simplefin")).toHaveCount(0);
});

// #1884: the switch on the Update check row persists across a reload.
test("the update check switch is on by default and stays off after a reload", async ({ page }) => {
  await seedOnboardedHousehold(page);
  await page.goto("/api/what-leaves");
  const row = page.getByTestId("destination-update-check");
  const toggle = row.getByRole("checkbox", { name: "Check for updates when fi-fore starts" });
  await expect(toggle).toBeChecked();

  await Promise.all([
    page.waitForResponse((resp) => resp.url().includes("/api/what-leaves/update-check") && resp.request().method() === "POST"),
    toggle.uncheck(),
  ]);
  await expect(row.getByTestId("update-check-state")).toContainText("Off: fi-fore contacts no host on its own. Check the downloads page for new versions.");

  await page.reload();
  await expect(toggle).not.toBeChecked();
  await expect(row.getByTestId("update-check-state")).toContainText("Off: fi-fore contacts no host on its own");

  await Promise.all([
    page.waitForResponse((resp) => resp.url().includes("/api/what-leaves/update-check")),
    toggle.check(),
  ]);
  await page.reload();
  await expect(toggle).toBeChecked();
});
