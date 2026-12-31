import { test, expect } from "./fixtures";

// Back to Top must never draw over an open dialog's buttons (#2434).
for (const size of [
  { name: "desktop", width: 1280, height: 800, bottom: 20 },
  { name: "390 wide", width: 390, height: 800, bottom: 90 },
]) {
  test(`Back to Top does not cover an open dialog's Save at ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto("/api/scenarios");
    await page.evaluate(() => {
      const spacer = document.createElement("div");
      spacer.style.height = "3000px";
      document.body.appendChild(spacer);
      window.scrollTo(0, 600);
    });
    await expect(page.locator("#scroll-to-top-btn")).not.toHaveClass(/hidden/);

    await page.evaluate((bottom) => {
      const modal = document.createElement("div");
      modal.className = "modal active";
      modal.innerHTML =
        `<div class="modal-content"><div class="modal-footer"><button type="button" id="dlg-save" style="position:fixed;bottom:${bottom}px;left:50%;transform:translateX(-50%)">Save changes</button></div></div>`;
      document.body.appendChild(modal);
    }, size.bottom);

    const hit = await page.evaluate(() => {
      const save = document.getElementById("dlg-save")!;
      const r = save.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id;
    });
    expect(hit).toBe("dlg-save");
  });
}
