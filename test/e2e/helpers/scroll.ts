import type { Page } from "@playwright/test";

// Five frames (~80ms) without movement: a smooth scroll has ended, or never started.
const STILL_FRAMES = 5;

/** Wait until the window stops scrolling, so a smooth scroll has landed before the test reads its position. */
export async function scrollSettled(page: Page): Promise<void> {
  await page.evaluate(
    (stillFrames) =>
      new Promise<void>((resolve) => {
        let last = window.scrollY;
        let still = 0;
        const tick = () => {
          still = window.scrollY === last ? still + 1 : 0;
          last = window.scrollY;
          if (still >= stillFrames) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    STILL_FRAMES,
  );
}
