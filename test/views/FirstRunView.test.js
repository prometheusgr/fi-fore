const { expect } = require("chai");

const {
  generateFirstRunRatioContent,
  generateFirstRunConnectContent,
} = require("../../dist/views/FirstRunView");

const buckets = (percentages) =>
  ["Needs", "Wants", "Savings"].map((name, i) => ({
    name,
    percentage: percentages[i],
    amount: percentages[i] * 10,
    targetPercentage: [50, 30, 20][i],
    colorCode: "#336699",
  }));

const ratio = (percentages, uncategorizedAmount = 0) => ({
  months: ["2026-10"],
  monthlyIncome: 3000,
  uncategorizedAmount,
  buckets: buckets(percentages),
});

const sync = { kind: "sync", transactions: 5, accounts: 2, failedAccounts: [] };

describe("FirstRunView (#795)", () => {
  describe("generateFirstRunRatioContent()", () => {
    it("states what synced, singular and plural", () => {
      const html = generateFirstRunRatioContent({
        ratio: ratio([50, 30, 20]),
        planMonth: "2026-10",
        source: { ...sync, transactions: 1, accounts: 1 },
      });
      expect(html).to.include("SimpleFIN synced 1 transaction from 1 account.");
      expect(generateFirstRunRatioContent({ ratio: ratio([50, 30, 20]), planMonth: "2026-10", source: sync })).to.include(
        "SimpleFIN synced 5 transactions from 2 accounts.",
      );
    });

    it("shows no-spending when there is no ratio at all", () => {
      const html = generateFirstRunRatioContent({ ratio: null, planMonth: "2026-10", source: sync });
      expect(html).to.include("No spending found in those months yet");
      expect(html).to.include('data-testid="first-run-next-step"');
    });

    it("does not claim no spending when it all sits outside a bucket yet", () => {
      const html = generateFirstRunRatioContent({
        ratio: ratio([0, 0, 0], 420),
        planMonth: "2026-10",
        source: sync,
      });
      expect(html).to.not.include("No spending found");
      expect(html).to.include('data-testid="first-run-uncategorized"');
      expect(html).to.not.include('class="ratio-bar"');
    });

    it("names failed accounts in one warning and escapes them", () => {
      const html = generateFirstRunRatioContent({
        ratio: ratio([50, 30, 20]),
        planMonth: "2026-10",
        source: { ...sync, failedAccounts: ["Card <b>", "Savings"] },
      });
      expect(html).to.match(/alert alert-warning[^>]*>[^<]*SimpleFIN couldn't sync Card &lt;b&gt;, Savings/);
      expect(html.match(/alert-warning/g)).to.have.length(1);
    });

    const csvSource = { kind: "csv", summary: { imported: 3, duplicates: 0, skipped: 0 } };

    for (const [name, source] of [["a sync", sync], ["a CSV", csvSource]]) {
      it(`leads to planning from a charge after ${name}, with one primary (#2300)`, () => {
        const html = generateFirstRunRatioContent({ ratio: ratio([50, 30, 20]), planMonth: "2026-10", source });
        expect(html).to.match(
          /href="\/days\?month=2026-10&amp;tab=review" data-testid="first-run-next-step">Plan from your charges</,
        );
        expect(html.match(/btn btn-primary/g)).to.have.length(1);
        expect(html).to.not.include("btn-secondary");
        expect(html).to.match(/data-testid="first-run-plan-how"[\s\S]*repeats, such as rent or pay[\s\S]*Other[\s\S]*Create plan item[\s\S]*how often/);
        expect(html).to.match(/href="\/api\/forecasts\/import\?from=first-run"[^>]*>Keep your plan in a spreadsheet\? Import it</);
        expect(html).to.not.include("Add your plan for");
      });
    }

    it("opens Check-in, without asking for a charge, when nothing came in (#2300)", () => {
      const html = generateFirstRunRatioContent({ ratio: null, planMonth: null, source: { ...sync, transactions: 0 } });
      expect(html).to.match(/href="\/days" data-testid="first-run-next-step">Open Check-in</);
      expect(html).to.not.include("first-run-plan-how");
    });

    it("shows the sync hint after a CSV only", () => {
      const synced = generateFirstRunRatioContent({ ratio: ratio([50, 30, 20]), planMonth: "2026-10", source: sync });
      const csv = generateFirstRunRatioContent({ ratio: ratio([50, 30, 20]), planMonth: "2026-10", source: csvSource });
      expect(synced).to.not.include("first-run-sync-hint");
      expect(csv).to.include('data-testid="first-run-sync-hint"');
      expect(csv).to.include('href="/first-run/connect"');
      expect(csv).to.include("Imported 3 transactions");
    });
  });

  describe("generateFirstRunConnectContent()", () => {
    it("escapes nothing it shouldn't and links nowhere near /onboarding", () => {
      const html = generateFirstRunConnectContent();
      expect(html).to.not.include("/onboarding");
      expect(html).to.not.match(/\sonclick=/);
    });
  });
});

describe("FirstRunView ratio bar gaps (#2380)", () => {
  const { generateFirstRunRatioPage } = require("../../dist/views/FirstRunView");

  it("parts neighbouring segments with a 2px gap in the page colour the bar sits on", () => {
    const html = generateFirstRunRatioPage({ ratio: ratio([50, 30, 20]), planMonth: "2026-10", source: sync });

    expect(html).to.match(/\.ratio-segment \+ \.ratio-segment::before \{[^}]*left: -1px; width: 2px; background: var\(--ground\)/);
    expect(html).to.match(/\.ratio-segment \{ position: relative;/);
  });
});
