const { expect } = require("chai");
const { renderMonthMixView } = require("../dist/views/MonthMixView");
const { bandBenchmark } = require("../dist/services/incomeBand");
const { assertCalibrationCopy } = require("../dist/services/benchmarkCopy");

// #615: the Mix lens shows a typical household in the chosen income band beside yours and the target.

const summary = (label, needs) => ({
  period: "2026-10_2026-10",
  periodLabel: label,
  ratios: [
    { categoryName: "Needs", targetPercentage: 50, actualPercentage: needs, variance: needs - 50 },
    { categoryName: "Wants", targetPercentage: 30, actualPercentage: 30, variance: 0 },
    { categoryName: "Savings", targetPercentage: 20, actualPercentage: 70 - needs, variance: 50 - needs },
  ],
  averageIncome: 4000,
  monthsIncluded: 1,
});

const month = (benchmark, forecast = { summary: summary("Forecast", 55) }) =>
  renderMonthMixView({
    ruleActive: true,
    month: "2026-10",
    actual: summary("Actual", 50),
    plan: summary("Plan", 45),
    forecast,
    room: [],
    benchmark,
  });

const count = (html, needle) => html.split(needle).length - 1;

describe("Mix income-band benchmark (#615)", () => {
  describe("band unset", () => {
    const html = month(null);

    it("offers one prompt to pick a band", () => {
      expect(count(html, 'data-testid="income-band-prompt"')).to.equal(1);
      expect(html).to.include("See how your mix compares to similar households — pick an income band");
    });

    it("leaves the chart as it was: no band values, no provenance", () => {
      expect(html).not.to.include('data-testid="ratio-band"');
      expect(html).not.to.include('data-testid="benchmark-footnote"');
    });

    it("says which income the band is measured on and that fi-fore keeps only the band", () => {
      expect(html).to.include("yearly income before taxes");
      expect(html).to.include("keeps only the band");
    });

    it("posts the band with the month it was picked on", () => {
      expect(html).to.match(/<form[^>]*hx-post="\/api\/mix\/income-band"/);
      expect(html).to.include('<input type="hidden" name="month" value="2026-10">');
      ["q1", "q2", "q3", "q4", "q5"].forEach((band) => expect(html).to.include(`name="band" value="${band}"`));
      expect(html).to.include("Under $29,932");
      expect(html).to.include("$57,452 – $94,510");
      expect(html).to.include("$155,925 or more");
    });

    it("needs no inline handlers", () => {
      expect(html).not.to.match(/\son(click|change|submit)=/);
    });
  });

  describe("band set", () => {
    const html = month(bandBenchmark("q3"));

    it("shows the band for each bucket on the blended Current block (#1544)", () => {
      const start = html.indexOf('data-testid="mix-current"');
      const section = html.slice(start, html.indexOf('data-testid="mix-plan"'));
      expect(section).to.match(/Needs \d+%[^<]*<span class="ratio-gap">[^<]*<\/span><span[^>]*> · band 67\.8%/);
      expect(section).to.include(" · band 13.7%");
      expect(section).to.include(" · band 8.4%†");
    });

    it("shows actual, target and band for each bucket on actuals and plan", () => {
      const settled = month(bandBenchmark("q3"), null);
      ["mix-actual", "mix-plan"].forEach((block) => {
        const html = settled;
        const start = html.indexOf(`data-testid="${block}"`);
        const section = html.slice(start, html.indexOf('data-testid="ratio-legend"', start) + 1200);
        expect(section, block).to.match(/Needs \d+% · target 50%<span[^>]*> · band 67\.8%/);
        expect(section, block).to.include(" · band 13.7%");
        expect(section, block).to.include(" · band 8.4%†");
      });
    });

    it("never shows the share-of-expenditures series next to an income ratio", () => {
      ["75.5", "15.3", "9.3%"].forEach((value) => expect(html).not.to.include(value));
    });

    it("adds one provenance footnote naming the source and linking the derivation", () => {
      expect(count(html, 'data-testid="benchmark-footnote"')).to.equal(1);
      const footnote = html.slice(html.indexOf('data-testid="benchmark-footnote"'));
      expect(footnote).to.include("share of income before taxes");
      expect(footnote).to.include("BLS Consumer Expenditure Survey 2024");
      expect(footnote).to.match(/href="https:\/\/github\.com\/prometheusgr\/fi-fore\/blob\/main\/docs\/BENCHMARKS\.md"/);
      expect(count(html, "deductions only")).to.equal(1);
    });

    it("names the band picked and offers to change or stop comparing", () => {
      expect(html).to.include("Income band: $57,452 – $94,510 before taxes");
      expect(html).to.match(/name="band" value="q3"[^>]*aria-pressed="true"/);
      expect(html).to.include('name="band" value="none"');
      expect(html).not.to.include('data-testid="income-band-prompt"');
    });

    it("keeps dollar amounts out of the footnote", () => {
      const start = html.indexOf('data-testid="benchmark-footnote"');
      const footnote = html.slice(start, html.indexOf("</div>", start));
      expect(footnote).not.to.match(/\$\s?\d/);
      const text = footnote.replace(/<[^>]+>/g, " ");
      expect(assertCalibrationCopy(text)).to.equal(text);
    });
  });

  it("offers no prompt when there is no ratio to compare", () => {
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: null, plan: null, room: [], benchmark: null });
    expect(html).not.to.include("income-band-prompt");
  });
});
