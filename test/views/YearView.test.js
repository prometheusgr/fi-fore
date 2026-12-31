// Year's one page (Y2, #2485) drawn from the sample household, December 15 2026.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../../dist/database/DatabaseManager");
const { ServiceContainer } = require("../../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../../dist/repositories/sampleHouseholdRepository");
const { getTestDatabasePath } = require("../helpers/testDatabase");
const { pinTimezone } = require("../helpers/pinTimezone");
const { renderYearPage, renderYearEmptyPage } = require("../../dist/views/YearView");
const { renderYearMonths } = require("../../dist/views/year/YearRows");
const { splitReadingWords } = require("../../dist/views/year/YearLongView");
const { renderRangePickerList } = require("../../dist/views/year/YearRange");
const { buildNetWorthBands } = require("../../dist/services/netWorthBands");
const { chartBands, renderYearAccounts } = require("../../dist/views/year/YearAccounts");
const { renderYearsOwned } = require("../../dist/views/components/YearsOwned");

const TODAY = "2026-12-15";

describe("YearView (#2485)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;
  let page;
  let html;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("year-view"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 15, 9)), TODAY);
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => TODAY, currentMonth: async () => "2026-12" });
    page = await services.get("yearPageService").getPage();
    html = renderYearPage(page, TODAY);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("is one page with no lenses: the range is the period chip", () => {
    expect(html).to.include("<title>Outlook - fi-fore</title>");
    expect(html).to.not.include('class="lens-tabs"');
    expect(html).to.match(/data-testid="period-label">2026 to 2036</);
    expect(html).to.include("Next 10 years");
    expect(html).to.include("/days/month-picker?period=range");
  });

  it("draws the plan's net worth with What-if's chart, one line and no what-if lines or toggles (#2466, #2468)", () => {
    expect(html.match(/data-testid="net-worth-chart"/g)).to.have.length(1);
    expect(html.match(/class="nw-chart-line/g)).to.have.length(1);
    expect(html).to.include('data-series="plan"');
    expect(html).to.not.include("toggle-scenario");
    expect(html).to.not.include("netWorthChart");
  });

  it("puts the split year by year beside the chart, against the standards, with its reading line", () => {
    expect(html).to.include('data-testid="year-split"');
    expect(html.match(/data-testid="year-split-row"/g).length).to.be.within(5, 8);
    expect(html).to.include('data-testid="year-split-reading"');
    expect(html).to.include("Needs 50%");
  });

  it("names what-ifs in the plan and hands the comparison to What-if", () => {
    expect(html).to.include('data-testid="year-includes"');
    expect(html).to.include('href="/api/scenarios"');
    expect(html).to.include("Compare what-ifs ›");
  });

  it("puts each growth assumption on a chip that edits in place", () => {
    for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate"]) {
      expect(html).to.include(`data-testid="year-chip-${key}"`);
    }
    expect(html).to.include('hx-put="/years/assumption"');
    expect(html).to.match(/Spending <b>\+3% a year<\/b>/);
  });

  it("reads the Cash and Investments chips as the defaults for accounts without a rate of their own (#2580)", () => {
    expect(html).to.match(/Cash by default <b>[\d.]+%<\/b>/);
    expect(html).to.match(/Investments by default <b>[\d.]+%<\/b>/);
    expect(html).to.include('<label for="year-chip-savings_interest_rate-input">Cash accounts earn, by default</label>');
    expect(html).to.include('<label for="year-chip-investment_growth_rate-input">Investment accounts grow, by default</label>');
  });

  it("names the accounts that grow at a rate of their own, each linked to its page (#2580)", () => {
    expect(html).not.to.include('data-testid="year-own-rates"');
    const [checking] = page.projection.accountLedger.accounts;
    const ledger = { ...page.projection.accountLedger, accounts: [{ ...checking, rate: 0.1, isDefault: false }, ...page.projection.accountLedger.accounts.slice(1)] };
    const own = renderYearPage({ ...page, projection: { ...page.projection, accountLedger: ledger } }, TODAY);
    expect(own).to.include('data-testid="year-own-rates"');
    expect(own).to.include(`Own rates: <a href="/api/accounts/${checking.accountId}"`);
    expect(own).to.match(new RegExp(`>${checking.name}</a> 0.1%`));
  });

  describe("what the household owns, gaining or losing value (#2611)", () => {
    const projectionWith = (paths) => ({ ...page.projection, ownedPaths: paths });
    const homePath = { id: 11, name: "Our <home>", kind: "home", rate: 3, isDefault: true, value: 400000, valueMonth: "2026-12", yearEnd: [400000, 412000, 424360], loan: null, equityYearEnd: null, shortYears: null };
    const carPath = {
      id: 12, name: "Hatchback", kind: "car", rate: -8, isDefault: false, value: 20000, valueMonth: "2026-12", yearEnd: [20000, 18400, 16928],
      loan: { accountId: 4, name: "Car loan" }, equityYearEnd: [1000, -600, 928], shortYears: { from: 2027, to: 2027 },
    };
    const owning = (paths) => renderYearPage({ ...page, projection: projectionWith(paths) }, TODAY);
    const text = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

    it("adds no owned chips or lines while nothing is owned", () => {
      const empty = owning([]);
      expect(empty).not.to.include('data-testid="year-chip-home_value_rate"');
      expect(empty).not.to.include('data-testid="years-owned"');
    });

    it("puts the default of each kind owned on a chip beside Cash and Investments, signed", () => {
      expect(owning([homePath])).not.to.include('data-testid="year-chip-car_value_rate"');
      const own = owning([homePath, carPath]);
      expect(own).to.match(/Homes by default <b>\+3%<\/b>/);
      expect(own).to.match(/Cars by default <b>\u221215%<\/b>/);
      expect(own).not.to.include('data-testid="year-chip-other_value_rate"');
      expect(owning([{ ...homePath, kind: "other" }])).to.match(/Other things by default <b>0%<\/b>/);
      expect(own).to.include('<label for="year-chip-car_value_rate-input">Cars gain or lose a year, by default</label>');
      expect(own).to.match(/id="year-chip-car_value_rate-input"[^>]*min="-50" max="20"/);
      expect(own).not.to.match(/id="year-chip-car_value_rate-input"[^>]*inputmode/);
      expect(own).to.match(/id="year-chip-inflation_rate-input"[^>]*inputmode="decimal"/);
    });

    it("names a thing with its own rate on the Own rates line, linked to its row on Accounts", () => {
      const own = owning([homePath, carPath]);
      expect(own).to.include('Own rates: <a href="/api/accounts#owned-12-rate">Hatchback</a> \u22128%');
      expect(own).not.to.include("#owned-11");
    });

    it("states each thing's value at the range's end, and its equity against the loan, a shortfall as a plain fact", () => {
      expect(owning([homePath])).to.include('data-testid="years-owned"');
      const lines = text(renderYearsOwned({ years: [2026, 2027, 2028], ownedPaths: [homePath, carPath] }));
      expect(lines).to.include("Our &lt;home&gt;: $400,000 as of Dec 2026, +3% a year, the default: $424,360 by 2028.");
      expect(lines).to.include("Hatchback: $20,000 as of Dec 2026, \u22128% a year: $16,928 by 2028; equity $928 against Car loan. Car loan owes more than Hatchback is worth in 2027, by up to $600.");
      expect(lines).not.to.match(/should|consider|refinanc|underwater/i);
      const stillShort = text(renderYearsOwned({ years: [2026, 2027, 2028], ownedPaths: [{ ...carPath, equityYearEnd: [1000, -600, -200], shortYears: { from: 2027, to: 2028 } }] }));
      expect(stillShort).to.include("$16,928 by 2028. Car loan owes more than Hatchback is worth from 2027 to 2028, by up to $600.");
      expect(stillShort).not.to.include("equity");
    });
  });

  describe("things one loan paid for (#2614)", () => {
    const text = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    const thing = (id, name, yearEnd) => ({ id, name, kind: "car", rate: 0, isDefault: true, value: yearEnd[0], valueMonth: "2026-12", yearEnd, loan: { accountId: 4, name: "Car loan" }, equityYearEnd: null, shortYears: null });
    const group = { loan: { accountId: 4, name: "Car loan" }, names: "Hatchback and Van", memberIds: [12, 13], valueYearEnd: [30000, 29000, 28000], equityYearEnd: [10000, 14000, 18000], shortYears: null };

    it("states one equity line for the group and none on each thing", () => {
      const lines = text(renderYearsOwned({ years: [2026, 2027, 2028], ownedPaths: [thing(12, "Hatchback", [20000, 19500, 19000]), thing(13, "Van", [10000, 9500, 9000])], ownedGroups: [group] }));
      expect(lines).to.include("Hatchback: $20,000 as of Dec 2026, 0% a year, the default: $19,000 by 2028.");
      expect(lines).to.include("Hatchback and Van together: $28,000 by 2028, equity $18,000 against Car loan.");
      expect(lines.match(/equity/g)).to.have.length(1);
    });

    it("states the years the loan owes more than the group is worth as a fact", () => {
      const short = { ...group, equityYearEnd: [-500, 1000, 2000], shortYears: { from: 2026, to: 2026 } };
      const lines = text(renderYearsOwned({ years: [2026, 2027, 2028], ownedPaths: [], ownedGroups: [short] }));
      expect(lines).to.include("Car loan owes more than Hatchback and Van are worth in 2026, by up to $500.");
    });
  });

  it("says where Savings leads in one line", () => {
    expect(html).to.include('data-testid="year-savings-leads"');
  });

  it("rows every year; this year opens to its months with its answer line", () => {
    expect(html.match(/data-testid="year-row"/g)).to.have.length(11);
    expect(html).to.match(/data-year="2026"[^>]*>\s*<div class="year-row-head"[^]*?aria-expanded="true"/);
    expect(html).to.include("2026 ends about $444 below the plan's savings");
    expect(html).to.include("January to August · no transactions and no plan yet");
    expect(html).to.include("$197 over plan");
    expect(html).to.include("$739 still planned");
    expect(html).to.include(`href="/api/month?year=2026"`);
    expect(html).to.include("Open in Trends ›");
  });

  it("loads a later year's months when it opens", () => {
    expect(html).to.include('hx-get="/years/months?year=2027"');
  });

  it("writes whole dollars", () => {
    expect(html).to.not.match(/\$\d[\d,]*\.\d\d/);
  });

  it("draws a later year's months from the plan, before growth", async () => {
    const months = renderYearMonths(await services.get("yearPageService").getYearMonths(2028), { today: TODAY, lines: page.rows[1].split });
    expect(months).to.include("Today's plan for 2028");
    expect(months.match(/data-testid="year-month"/g)).to.have.length(12);
  });

  it("offers 5, 10 and 20 years in the range picker", () => {
    const list = renderRangePickerList(10, 2026);
    expect(list).to.include("2026 to 2031");
    expect(list).to.include("2026 to 2046");
    expect(list.match(/hx-put="\/years\/range"/g)).to.have.length(3);
    expect(list).to.match(/aria-current="true"[^>]*>[^]*?10 years/);
  });

  it("shows the empty state with no plan", () => {
    expect(renderYearEmptyPage()).to.include("Add a plan item");
  });

  describe("splitReadingWords", () => {
    const growth = { inflation_rate: 3, income_growth_rate: 3 };
    it("names the year a bucket passes its standard and where it ends", () => {
      const reading = { kind: "outside", bucket: "Needs", line: 50, isFloor: false, already: false, from: { year: 2027, share: 53 }, last: { year: 2036, share: 69 } };
      expect(splitReadingWords(reading, { inflation_rate: 3, income_growth_rate: 0 })).to.equal(
        "The plan puts Needs past the 50% standard in 2027 (53%), about 69% by 2036. Spending grows 3% a year; income stays flat.",
      );
    });
    it("says a bucket already outside from the first year, Savings as a floor", () => {
      const reading = { kind: "outside", bucket: "Savings", line: 20, isFloor: true, already: true, from: { year: 2026, share: 18 }, last: { year: 2036, share: 12 } };
      expect(splitReadingWords(reading, growth)).to.equal("The plan puts Savings under the 20% standard from 2026 (18%), about 12% by 2036.");
    });
    it("says the split stays within its standards", () => {
      const reading = { kind: "within", lines: [{ bucket: "Needs", line: 50 }, { bucket: "Wants", line: 30 }, { bucket: "Savings", line: 20 }], lastYear: 2036 };
      expect(splitReadingWords(reading, growth)).to.equal("Needs, Wants and Savings stay within 50/30/20 through 2036.");
    });
  });
  describe("net worth by account (#2583)", () => {
    const last = 2036;
    const tableOf = (source) => {
      const tables = source.match(/<table[^>]*data-testid="year-accounts-table"[^]*?<\/table>/g);
      expect(tables, "one table for every year").to.have.length(1);
      return tables[0];
    };
    const detail = (source, year) => {
      const table = tableOf(source);
      const at = year - Number(table.match(/data-first-year="(\d+)"/)[1]);
      const cell = (row, name) => row.match(new RegExp(`data-${name}="([^"]*)"`))[1].split("|")[at];
      const rows = [...table.matchAll(/<tr data-band[^]*?<\/tr>/g)].map((m) => ({
        label: m[0].match(/<th scope="row">([^]*?)<\/th>/)[1].replace(/<[^>]*>/g, ""),
        rate: m[0].replace(/<[^>]*>/g, " ").replace(/\s+/g, " "),
        balance: cell(m[0], "balances"),
        growth: cell(m[0], "growths"),
      }));
      return { rows, total: cell(table.match(/<tfoot>[^]*?<\/tfoot>/)[0], "totals"), table };
    };

    it("stacks each account under the net worth line, with Owed as a band of its own", () => {
      expect(html.match(/<polygon class="nw-chart-band"/g).length).to.be.at.least(3);
      for (const name of ["Everyday Checking", "Rainy Day Savings", "Brokerage", "Owed"]) {
        expect(html).to.match(new RegExp(`class="nw-chart-key[^"]*" data-series="[^"]+">[^]*?${name}</span>`));
      }
      expect(html).to.include('data-series="plan"');
      expect(html).to.match(/Net worth<\/span> <span class="nw-chart-end">\$[\d,]+ by 2036/);
    });

    it("lists each account's balance, rate and that year's growth for the picked year, the last year by default", () => {
      expect(html).to.include('data-testid="year-accounts"');
      expect(html).to.match(new RegExp(`data-testid="year-accounts-year">${last}<`));
      const table = tableOf(html);
      expect(table).to.not.match(/^<table[^>]*\shidden/);
      expect(table).to.include(`data-year="${last}"`);
      const brokerage = detail(html, last).rows.find((row) => row.label === "Brokerage");
      expect(brokerage.rate).to.include("7%");
      expect(brokerage.balance).to.match(/^\$[\d,]+$/);
      expect(brokerage.growth).to.match(/^\+\$[\d,]+$/);
      expect(table).to.match(/<td class="year-num"[^>]*>\$[\d,]+<\/td>/);
      expect(detail(html, last).rows.map((row) => row.label)).to.include("Owed");
      expect(detail(html, 2030).rows.find((row) => row.label === "Brokerage").balance).to.not.equal(brokerage.balance);
    });

    it("adds every row to the net worth shown that year, exactly", () => {
      const dollars = (text) => Number(text.replace(/[$,+]/g, "").replace("−", "-"));
      for (const row of page.projection.projections) {
        const { rows, total } = detail(html, row.year);
        expect(total).to.equal(`$${Math.round(row.endNetWorth).toLocaleString("en-US")}`);
        expect(rows.length).to.equal(page.bands.lines.length);
        expect(rows.reduce((sum, r) => sum + dollars(r.balance), 0)).to.equal(dollars(total));
      }
    });

    it("draws one table for every year, not one per year, so twenty years of fifteen accounts stays light", () => {
      const years = Array.from({ length: 21 }, (_, i) => 2026 + i);
      const lines = Array.from({ length: 15 }, (_, a) => ({ kind: "account", label: `Account number ${a}`, band: "other", rate: 4.5, lands: null, balances: years.map((_, i) => 12345.6 * (a + 1) * 1.04 ** i), whole: years.map((_, i) => Math.round(12345.6 * (a + 1) * 1.04 ** i)), growth: years.map((_, i) => 500.4 * (a + 1) * 1.04 ** i) }));
      const bands = { years, bands: [{ key: "other", label: "Other", kind: "other", slot: null, values: years.map(() => 1) }], lines };
      const big = renderYearAccounts({ bands, projection: { projections: years.map((_, i) => ({ endNetWorth: 1e6 + i * 1000 })) } });
      expect(big.match(/<table/g)).to.have.length(1);
      expect(Buffer.byteLength(big)).to.be.below(30000);
    });

    it("colours each account band by its slot, Owned hatched, Other and Owed in their own greys", () => {
      const bands = chartBands({
        years: [2026],
        bands: [
          { key: "account-0", label: "A", kind: "account", slot: 0, values: [1] },
          { key: "account-1", label: "B", kind: "account", slot: 1, values: [1] },
          { key: "other", label: "Other accounts (2)", kind: "other", slot: null, values: [1] },
          { key: "owned", label: "Owned", kind: "owned", slot: null, values: [1] },
          { key: "owed", label: "Owed", kind: "owed", slot: null, values: [-1] },
        ],
        lines: [],
      });
      expect(bands.map((b) => [b.key, b.fill, b.pattern ?? null])).to.deep.equal([
        ["account-0", "var(--series-2)", null],
        ["account-1", "var(--series-3)", null],
        ["other", "var(--text-disabled)", null],
        ["owned", "var(--text-muted)", "hatch"],
        ["owed", "var(--text)", null],
      ]);
    });

    it("says where the plan's money lands as a fact, and states the growth each account adds in the reading", () => {
      expect(html).to.match(/data-testid="year-accounts-lands"[^>]*>[^<]*Everyday Checking/);
      expect(html).to.match(/data-testid="year-accounts-reading"[^>]*>In 2036 growth adds \$[\d,]+ to [^<]+ at [\d.]+%/);
      const section = html.match(/data-testid="year-accounts"[^]*?<\/section>/)[0];
      expect(section).to.not.match(/\b(should|consider|move money|try)\b/i);
    });

    it("steps the picked year with buttons that name the year they go to", () => {
      expect(html).to.match(/data-action="year-accounts-step" data-step="-1"[^>]*aria-label="Show 2035"/);
      expect(html).to.match(/data-action="year-accounts-step" data-step="1"[^>]*disabled/);
    });

    it("counts an owned thing at each year's own value, and leaves out what nobody holds", () => {
      const rows = page.projection.projections.map((row, i) => ({ ...row, ownedValue: 1000 * (i + 1), endNetWorth: row.endNetWorth - (row.ownedValue || 0) + 1000 * (i + 1) }));
      const projection = { ...page.projection, projections: rows, ownedPaths: [] };
      const owned = renderYearPage({ ...page, projection, bands: buildNetWorthBands(projection) }, TODAY);
      const own2030 = detail(owned, 2030).rows.find((row) => row.label === "Owned");
      expect(own2030.rate).to.include("each at its rate");
      expect([own2030.balance, own2030.growth]).to.deep.equal(["$5,000", "+$1,000"]);
      expect(owned).not.to.include("at recorded value");
      expect(detail(owned, 2036).rows.find((row) => row.label === "Owned").balance).to.equal("$11,000");
      const noOwnedRows = page.projection.projections.map((row) => ({ ...row, ownedValue: 0, endNetWorth: row.endNetWorth - (row.ownedValue || 0) }));
      const noOwnedProjection = { ...page.projection, projections: noOwnedRows, ownedPaths: [] };
      const noOwned = renderYearPage({ ...page, projection: noOwnedProjection, bands: buildNetWorthBands(noOwnedProjection) }, TODAY);
      expect(detail(noOwned, 2036).rows.map((row) => row.label)).to.not.include("Owned");
    });
  });
});
