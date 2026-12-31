// The sidebar's two sections (#2736): Spending (Cash, Cards) above, Worth (Investment, Owned, Loans) and net worth below.
const { expect } = require("chai");
const { buildAccountSummary } = require("../dist/utils/accountSummary");
const { renderAccountSummaryPanel } = require("../dist/views/components/AccountSummaryPanel");

const TODAY = new Date("2026-12-16T12:00:00");

function account(id, name, type, balance) {
  return { id, name, account_type: type, transaction_count: 1, total_balance: balance };
}

function thing(id, name, kind, value) {
  return { id, kind, name, value, value_month: "2026-11", loan_account_id: null, purchase_month: null, address: null, vehicle_year: null, vehicle_make: null, vehicle_model: null, growth_rate: null };
}

const checking = account(1, "Checking", "cash", 12400);
const visa = account(2, "Visa", "credit", -2100);
const brokerage = account(3, "Brokerage", "investment", 89000);
const mortgage = account(4, "Mortgage", "credit", -248000);
const home = thing(1, "Home", "home", 400000);
const car = thing(2, "Car", "car", 25000);
const loanIds = new Set([4]);

function panel(summary) {
  return renderAccountSummaryPanel(summary, { today: "2026-12-16" });
}

function section(html, name) {
  const match = new RegExp(`<section[^>]*data-testid="account-summary-${name}"[\\s\\S]*?</section>`).exec(html);
  return match ? match[0] : null;
}

describe("Sidebar Spending and Worth sections (#2736)", () => {
  describe("buildAccountSummary", () => {
    it("orders account groups Cash, Cards, Investment, Loans", () => {
      const summary = buildAccountSummary([checking, visa, brokerage, mortgage], [], TODAY, { loanIds });
      expect(summary.groups.map((g) => g.type)).to.deep.equal(["cash", "credit", "investment", "loan"]);
    });

    it("leaves Investment out when the household has no investment account", () => {
      const summary = buildAccountSummary([checking, visa], [], TODAY);
      expect(summary.groups.map((g) => g.type)).to.deep.equal(["cash", "credit"]);
    });

    it("groups what the household owns with each thing's entered value and a total", () => {
      const summary = buildAccountSummary([checking], [], TODAY, { owned: [home, car] });
      expect(summary.owned.total).to.equal(425000);
      expect(summary.owned.things.map((t) => [t.id, t.name, t.value])).to.deep.equal([
        [1, "Home", 400000],
        [2, "Car", 25000],
      ]);
      expect(buildAccountSummary([checking], [], TODAY).owned).to.equal(null);
    });

    it("counts net worth as cash, investments and owned things less cards and loans", () => {
      const summary = buildAccountSummary([checking, visa, brokerage, mortgage], [], TODAY, { loanIds, owned: [home, car] });
      expect(summary.worth).to.deep.equal({ own: 526400, owe: 250100, netWorth: 276300 });
    });

    it("has no worth section when nothing is invested, owned or borrowed", () => {
      expect(buildAccountSummary([checking, visa], [], TODAY).worth).to.equal(null);
    });

    it("keeps the worth section for a household with only a loan beside its spending", () => {
      const summary = buildAccountSummary([checking, mortgage], [], TODAY, { loanIds });
      expect(summary.worth).to.deep.equal({ own: 12400, owe: 248000, netWorth: -235600 });
    });
  });

  describe("renderAccountSummaryPanel", () => {
    const full = panel(buildAccountSummary([checking, visa, brokerage, mortgage], [], TODAY, { loanIds, owned: [home, car] }));

    it("puts Cash and Cards in the Spending section, Investment, Owned and Loans in the Worth section", () => {
      const spending = section(full, "spending");
      const worth = section(full, "worth");
      expect(spending).to.include('data-group="cash"').and.include('data-group="credit"');
      expect(spending).to.not.include('data-group="investment"');
      const order = ["investment", "owned", "loan"].map((type) => worth.indexOf(`data-group="${type}"`));
      expect(order.every((i) => i > -1), "all three in Worth").to.equal(true);
      expect(order).to.deep.equal([...order].sort((a, b) => a - b));
      expect(full.indexOf("account-summary-spending")).to.be.lessThan(full.indexOf("account-summary-worth"));
    });

    it("names the sections for screen readers with visually hidden headings, no visible headers", () => {
      expect(section(full, "spending")).to.match(/<section[^>]*aria-labelledby="account-summary-spending-heading"/);
      expect(section(full, "spending")).to.match(/<h2 class="sr-only" id="account-summary-spending-heading">Spending<\/h2>/);
      expect(section(full, "worth")).to.match(/<h2 class="sr-only" id="account-summary-worth-heading">Worth<\/h2>/);
    });

    it("prefixes the heading ids for the More menu copy", () => {
      const more = renderAccountSummaryPanel(buildAccountSummary([checking, brokerage], [], TODAY), { today: "2026-12-16", idPrefix: "more-" });
      expect(more).to.include('id="more-account-summary-worth-heading"');
      expect(more).to.include('aria-labelledby="more-account-summary-worth-heading"');
    });

    it("labels the credit group Cards", () => {
      expect(full).to.match(/data-testid="account-summary-group-credit"[\s\S]*?account-summary-label nav-label">Cards</);
    });

    it("lists each owned thing with its value under an expandable Owned total", () => {
      const owned = /<details[^>]*data-testid="account-summary-group-owned"[\s\S]*?<\/details>/.exec(full)[0];
      expect(owned).to.match(/account-summary-label nav-label">Owned</);
      expect(owned).to.include(">$425,000<");
      expect(owned).to.match(/data-testid="account-summary-owned-1"[\s\S]*?>Home<[\s\S]*?>\$400,000</);
      expect(owned).to.match(/data-testid="account-summary-owned-2"[\s\S]*?>Car<[\s\S]*?>\$25,000</);
    });

    it("ends the Worth section with net worth and what is owned and owed beneath it", () => {
      const worth = section(full, "worth");
      const line = /<div[^>]*data-testid="account-summary-networth"[\s\S]*?<\/div>/.exec(worth)[0];
      expect(line).to.include(">Net worth<").and.include(">$276,300<");
      expect(line).to.not.include("<details");
      expect(worth).to.match(/data-testid="account-summary-networth-breakdown"[^>]*>Own\u00a0\$526,400 · Owe\u00a0\$250,100</);
      expect(worth.indexOf("account-summary-networth")).to.be.greaterThan(worth.indexOf('data-group="loan"'));
    });

    it("does not show a visible balance-basis callout", () => {
      expect(full).to.not.include("account-summary-basis");
    });

    it("hides the Worth section and net worth with no investments, owned things or loans", () => {
      const html = panel(buildAccountSummary([checking, visa], [], TODAY));
      expect(section(html, "spending")).to.not.equal(null);
      expect(section(html, "worth")).to.equal(null);
      expect(html).to.not.include("account-summary-networth");
    });

    it("shows Owned and net worth without an Investment group when nothing is invested", () => {
      const html = panel(buildAccountSummary([checking], [], TODAY, { owned: [home] }));
      const worth = section(html, "worth");
      expect(worth).to.include('data-group="owned"');
      expect(worth).to.not.include('data-group="investment"');
      expect(worth).to.include('data-testid="account-summary-networth"');
    });
  });
});
