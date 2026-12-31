const { expect } = require("chai");

let GettingStartedPanel;
try {
  GettingStartedPanel = require("../../dist/views/components/GettingStartedPanel");
} catch {
  GettingStartedPanel = require("../../src/views/components/GettingStartedPanel");
}

const { generateGettingStartedPanel, getGettingStartedStyles } =
  GettingStartedPanel;

describe("GettingStartedPanel", () => {
  describe("generateGettingStartedPanel()", () => {
    const none = { newestMonth: null, hasForecast: false };

    it("renders a welcome message", () => {
      const html = generateGettingStartedPanel(none);

      expect(html).to.include("getting-started-panel");
      expect(html).to.include("get your finances loaded");
    });

    it("step 1 is Connect your bank, open until any transactions exist", () => {
      const html = generateGettingStartedPanel(none);

      expect(html).to.include("Connect your bank");
      expect(html).to.include("Sync with SimpleFIN, or import a file");
      expect(html).to.match(/step-1[^>]*incomplete/);
      expect(html).to.include('data-testid="getting-started-step-step-1"');
    });

    it("step 1 is complete once any transactions exist", () => {
      const html = generateGettingStartedPanel({ ...none, newestMonth: "2026-10" });

      expect(html).to.match(/step-1[^>]*complete[^"]*"/);
      expect(html).not.to.match(/step-1[^>]*incomplete/);
    });

    it("step 1 opens the Import hub's Sync option, never an inline handler (#476)", () => {
      const html = generateGettingStartedPanel(none);
      const step = html.match(/<a[^>]*class="step-item step-1[^>]*>[\s\S]*?<\/a>/);

      expect(step).to.not.be.null;
      expect(step[0]).to.include('href="/api/import?option=sync"');
      expect(step[0]).to.include('data-action="open-import-window"');
      expect(html).to.not.match(/\sonclick=/);
      expect(html).to.not.include("openImportWindow");
      expect(step[0]).to.not.include("/onboarding/dismiss-guide");
    });

    it("step 2 is Add your plan, from the newest month's charges once there are some (#2300)", () => {
      const html = generateGettingStartedPanel({ ...none, newestMonth: "2026-10" });

      expect(html).to.include("Add your plan");
      expect(html).to.match(/step-2[^>]*incomplete/);
      expect(html).to.match(/<a href="\/days\?month=2026-10&amp;tab=review"\s+class="step-item step-2/);
      expect(html).to.include("Pick a charge that repeats, such as rent or pay, then Other › Create plan item");
      expect(html).to.not.include('href="/api/forecasts"');
    });

    it("step 2 opens Plan items while there is no charge to plan from", () => {
      const html = generateGettingStartedPanel(none);

      expect(html).to.match(/<a href="\/api\/forecasts"\s+class="step-item step-2/);
      expect(html).to.not.include("Pick a charge");
    });

    it("step 2 is complete once a forecast exists", () => {
      const html = generateGettingStartedPanel({ newestMonth: "2026-10", hasForecast: true });

      expect(html).to.match(/step-2[^>]*complete[^"]*"/);
      expect(html).not.to.match(/step-2[^>]*incomplete/);
    });

    it("no longer asks for an account first: sync and CSV both create them", () => {
      const html = generateGettingStartedPanel(none);

      expect(html).to.not.include("Create an Account");
      expect(html).to.not.include('href="/api/accounts"');
      expect(html).to.not.include("step-3");
    });

    it("CTA follows the first open step", () => {
      const first = generateGettingStartedPanel(none);
      expect(first).to.match(/getting-started-cta[^>]*>Connect your bank</);

      const second = generateGettingStartedPanel({ ...none, newestMonth: "2026-10" });
      expect(second).to.match(/getting-started-cta[^>]*>Add your plan</);
    });

    it("CTA is the shared primary button, not a one-off", () => {
      const html = generateGettingStartedPanel(none);

      expect(html).to.match(/class="btn btn-primary"[^>]*data-testid="getting-started-cta"/);
      expect(html).to.not.include("btn-cta");
      expect(getGettingStartedStyles()).to.not.include(".btn-cta");
    });

    it("shows all-done message when all steps are complete", () => {
      const html = generateGettingStartedPanel({ newestMonth: "2026-10", hasForecast: true });

      expect(html).to.include("all set");
    });

    it("includes dismiss button with HTMX attributes", () => {
      const html = generateGettingStartedPanel(none);

      expect(html).to.include('hx-post="/onboarding/dismiss-guide"');
      expect(html).to.include('data-testid="dismiss-guide"');
    });
  });

  describe("getGettingStartedStyles()", () => {
    it("returns CSS styles", () => {
      const css = getGettingStartedStyles();

      expect(css).to.include(".getting-started-panel");
      expect(css).to.include(".step-item");
    });
  });
});
