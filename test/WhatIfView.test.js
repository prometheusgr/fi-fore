// What-if's page (#2466): the long view leads, the 50/30/20 split stays beside it, the columns read years first.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { renderWhatIfPage } = require("../dist/views/WhatIfView");
const { answerWords, splitChangeWords } = require("../dist/views/whatif/WhatIfLead");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ,/g, ",").trim();

describe("What-if page view (#2466)", function () {
  this.timeout(20000);
  let db;
  let page;
  const ids = {};

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("whatif-view"));
    await db.waitUntilReady();
    const services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    const forecasts = services.get("forecastService");
    await forecasts.createForecastItem({ category: "Paycheck", amount: 5000, frequency: "monthly", target_month: "2026-01" });
    await forecasts.createForecastItem({ category: "Home Mortgage", amount: -2000, frequency: "monthly", target_month: "2026-01" });
    const scenarios = services.get("scenarioService");
    ids.car = (
      await scenarios.createScenarioWithItems({ name: "A car", is_active: false, start_month: "2027-03" }, [
        { category: "Automotive", title: "Down payment", amount: -4000, frequency: "once", target_month: "2027-03" },
        { category: "Automotive", title: "Car loan", amount: -900, frequency: "monthly", target_month: "2027-03", end_month: "2032-02" },
      ])
    ).id;
    ids.child = (
      await scenarios.createScenarioWithItems({ name: "A child", is_active: false, start_month: "2027-09" }, [
        { category: "Childcare", amount: -2500, frequency: "monthly", target_month: "2027-09" },
      ])
    ).id;
    page = services.get("whatIfPageService");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("leads with the answer and the net worth chart, the splits beside it", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car], together: false }));
    const answer = html.indexOf('data-testid="whatif-answer"');
    const chart = html.indexOf('data-testid="net-worth-chart"');
    const split = html.indexOf('data-testid="whatif-split"');
    const columns = html.indexOf('data-testid="whatif-compare"');
    const lines = html.indexOf('data-testid="whatif-group"');
    expect(answer).to.be.greaterThan(-1);
    expect([answer, chart, split, columns, lines]).to.deep.equal([answer, chart, split, columns, lines].sort((a, b) => a - b));
    expect(html).to.include('data-line-style="solid"');
    expect(html).to.include('data-line-style="dashed"');
  });

  it("shows the plan's split and the what-if's, and highlights the bucket it moves on the bar and in words", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car], together: false }));
    const splits = [...html.matchAll(/<div class="whatif-split[^"]*" data-col="([^"]+)"[^>]*?(?:data-changed="(\w+)")?>/g)].map((m) => [m[1], m[2]]);
    expect(splits.map(([col]) => col)).to.deep.equal(["plan", String(ids.car)]);
    expect(splits[0][1]).to.equal(undefined);
    const bucket = splits[1][1];
    expect(["needs", "wants", "savings"]).to.include(bucket);
    const change = text(html.match(/data-testid="whatif-split-change"[^>]*>([\s\S]*?)<\/p>/)[1]);
    const name = bucket[0].toUpperCase() + bucket.slice(1);
    expect(change).to.match(new RegExp(`^${name} \\d+% → \\d+%, (\\d+ points (over|under)|within|at or above) \\d+%$`));
  });

  it("reads the columns years first, then the month", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car], together: false }));
    const rows = [...html.matchAll(/<th scope="row"[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1]));
    expect(rows.slice(0, 4)).to.deep.equal(["Net worth, end of 2027", "Net worth in 5 years, 2031", "Net worth in 10 years, 2036", "Falls below $0"]);
    expect(rows.slice(4)).to.deep.equal(["A month, once it starts", "Left a month", "Up front", "Paid back by", "Add to plan"]);
  });

  it("adds Together dotted, and keeps every column but the plan and the first what-if off a phone", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car, ids.child], together: true }));
    expect(html).to.include('data-line-style="dotted"');
    const hidden = [...html.matchAll(/<th scope="col" class="[^"]*is-phone-hidden[^"]*" data-col="([^"]+)"/g)].map((m) => m[1]);
    expect(hidden).to.deep.equal([String(ids.child), "together"]);
    expect(html).to.match(/<polyline class="nw-chart-line is-phone-hidden" data-series="together"/);
    expect(html).to.include('data-testid="whatif-phone-pick"');
  });

  it("offers New what-if with the starters and Blank, and starter cards only on an empty page", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car], together: false }));
    expect(html).to.include('data-testid="whatif-new-blank"');
    expect(html.match(/data-testid="whatif-new-starter"/g)).to.have.length(9);
    expect(html).to.not.include('data-testid="whatif-starter"');
  });

  it("puts each line on the compact plan row with its months, category pencil and menu", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car], together: false }));
    const group = html.slice(html.indexOf('data-testid="whatif-group"'));
    expect(group).to.include("Car loan");
    expect(group).to.include("Mar 2027 → Feb 2032");
    expect(group).to.include('data-action="plan-edit-category"');
    expect(group).to.include('data-action="plan-edit"');
    expect(group).to.include('data-action="plan-delete"');
    expect(group).to.include('data-testid="whatif-state">Trying');
  });

  it("names the page What-if and draws in palette tokens only", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car], together: false }));
    expect(html).to.include("<title>What-if");
    const body = html.slice(html.indexOf('data-controller="whatif"'), html.indexOf('id="forecast-modal"'));
    expect(body).to.not.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b(?![\w-])/i);
  });

  describe("answer words", () => {
    const base = { leftMonthly: -266, from: "2027-10", belowZeroYear: 2030, lastYear: 2036, lastNetWorth: -80000, versusPlan: -120000 };

    it("reads Together short every month and the year net worth falls below $0", () => {
      const words = answerWords({ ...base, subject: { kind: "together", names: ["A car", "A child"] } });
      expect(words).to.equal("Together, A car and A child leave you $266 short every month from October 2027; net worth falls below $0 in 2030.");
    });

    it("reads a what-if that never crosses $0 with where it ends against the plan", () => {
      const words = answerWords({ ...base, subject: { kind: "one", name: "A car" }, leftMonthly: 410, from: null, belowZeroYear: null, lastNetWorth: 150000, versusPlan: -42000 });
      expect(words).to.match(/^A car leaves you \$410 a month; net worth stays above \$0, \$150,000 by 2036, \$42,000 less than the plan\.$/);
    });
  });

  it("reads a crossing as a fact: the share, the standard and the month (#2579)", () => {
    const words = splitChangeWords({ bucket: "Needs", before: 54, after: 47.4, line: 50, isFloor: false, crosses: true, from: "2027-03" });
    expect(words).to.deep.equal({ lead: "Needs 54% → 47%", rest: "under the 50% standard from March 2027" });
    const over = splitChangeWords({ bucket: "Needs", before: 48, after: 55, line: 50, isFloor: false, crosses: true, from: "2027-03" });
    expect(over.rest).to.equal("5 points over the 50% standard from March 2027");
    const savings = splitChangeWords({ bucket: "Savings", before: 15, after: 22, line: 20, isFloor: true, crosses: true, from: "2027-03" });
    expect(savings.rest).to.equal("at or above the 20% standard from March 2027");
    const onTheLine = splitChangeWords({ bucket: "Needs", before: 51, after: 50, line: 50, isFloor: false, crosses: true, from: "2027-03" });
    expect(onTheLine.rest).to.equal("at the 50% standard from March 2027");
  });

  it("reads a split's change against its line, Savings as a floor", () => {
    expect(splitChangeWords({ bucket: "Needs", before: 54, after: 62, line: 50, isFloor: false, crosses: false, from: null })).to.deep.equal({ lead: "Needs 54% → 62%", rest: "12 points over 50%" });
    expect(splitChangeWords({ bucket: "Savings", before: 22, after: 15, line: 20, isFloor: true, crosses: false, from: null })).to.deep.equal({ lead: "Savings 22% → 15%", rest: "5 points under 20%" });
  });
});
