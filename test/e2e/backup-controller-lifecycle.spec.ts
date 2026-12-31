import { test, expect } from "./fixtures";
import { seedOnboardedHousehold } from "./helpers/test-data";
import { backupBridgeCalls, stubBackupBridge } from "./helpers/backup-bridge";

// #1373: Backup & Restore is driven by public/backup-controller.js, with no inline script or handlers.

test.describe("Backup & Restore - controller lifecycle", () => {
  test.beforeEach(async ({ page }) => {
    await seedOnboardedHousehold(page);
    await stubBackupBridge(page, null);
    await page.goto("/api/backup");
    await expect(page.getByRole("button", { name: "Save Backup…" })).toBeVisible();
  });

  test("has no inline handlers or inline script", async ({ page }) => {
    const inline = await page.evaluate(() => {
      const root = document.querySelector('[data-controller="backup"]')!;
      const handlers = [root, ...Array.from(root.querySelectorAll("*"))].filter((el) =>
        ["onclick", "onchange", "onsubmit", "oninput"].some((attr) => el.hasAttribute(attr)),
      ).length;
      const scripts = Array.from(root.parentElement!.querySelectorAll("script")).filter((s) => !s.src).length;
      return { handlers, scripts };
    });
    expect(inline).toEqual({ handlers: 0, scripts: 0 });
  });

  test("re-init after an htmx swap binds once, not twice", async ({ page }) => {
    await page.evaluate(() => {
      const root = document.querySelector('[data-controller="backup"]')!;
      const fresh = root.cloneNode(true) as HTMLElement;
      fresh.removeAttribute("data-bound");
      root.replaceWith(fresh);
      document.dispatchEvent(new Event("htmx:afterSwap"));
      document.dispatchEvent(new Event("htmx:afterSwap"));
    });

    await page.getByRole("button", { name: "Save Backup…" }).click();
    await expect.poll(async () => (await backupBridgeCalls(page)).save).toBe(1);
    await page.getByRole("button", { name: "Choose Backup to Restore…" }).click();
    await expect.poll(async () => (await backupBridgeCalls(page)).open).toBe(1);
  });
});
