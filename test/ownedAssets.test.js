// What the household owns (#2501): Owned rows with equity against the loan that paid for them, net worth that counts them, and the loan page's What it paid for.

const { expect } = require("chai");
const { buildAccountsPage } = require("../dist/services/accountsPage");
const { buildAccountPage } = require("../dist/services/accountPage");

const TODAY = "2026-12-16";

const checking = { id: 1, name: "Checking", account_type: "cash", transaction_count: 3, total_balance: 44668 };
const homeLoan = {
  id: 4,
  name: "Home loan",
  account_type: "credit",
  transaction_count: 0,
  calculated_balance: -248000,
  latest_statement_date: "2026-11-30",
  latest_statement_balance: -248000,
  balance_discrepancy: 0,
  loan: { account_id: 4, annual_rate: 5.25, payment_forecast_id: 9 },
};
const card = { id: 3, name: "Rewards Card", account_type: "credit", transaction_count: 4, calculated_balance: -1000 };
const loanInput = { accountId: 4, name: "Home loan", balance: -248000, annualRate: 5.25, payment: { label: "Home Mortgage", monthly: 1650 }, paymentForecastId: 9 };

const home = { id: 11, kind: "home", name: "Home", value: 410000, value_month: "2026-11", loan_account_id: 4 };
const car = { id: 12, kind: "car", name: "2019 hatchback", value: 9500, value_month: "2026-10", loan_account_id: null };

const input = (overrides = {}) => ({
  accounts: [checking, card, homeLoan],
  balanceChecks: {},
  nextCardPayments: [],
  loans: [loanInput],
  owned: [home, car],
  today: TODAY,
  ...overrides,
});

const page = (overrides = {}) => buildAccountsPage({ ...input(), show: "all", q: "", ...overrides });
const loanPage = (overrides = {}) => buildAccountPage({ ...input(), accountId: 4, statements: [], ...overrides });

describe("Owned things (#2501)", () => {
  describe("net worth", () => {
    it("counts what the household owns beside its money, less what it owes", () => {
      const { answer } = page();
      expect(answer.own).to.equal(44668 + 410000 + 9500);
      expect(answer.owe).to.equal(249000);
      expect(answer.netWorth).to.equal(44668 + 419500 - 249000);
    });

    it("gives an Owned fact after the money, with the values the household entered", () => {
      const owned = page().answer.facts.find((f) => f.kind === "owned");
      expect(page().answer.facts.map((f) => f.kind)).to.deep.equal(["cash", "investment", "owned", "cards", "loans"]);
      expect(owned).to.deep.include({ label: "Owned", total: 419500, note: "2 things, values you entered" });
    });

    it("leaves the Owned fact out until something is owned, and no longer says a home's value isn't counted", () => {
      const { answer } = page({ owned: [] });
      expect(answer.facts.map((f) => f.kind)).to.deep.equal(["cash", "investment", "cards", "loans"]);
      expect(answer).not.to.have.property("loanAssetNote");
    });
  });

  describe("Owned rows", () => {
    it("lists each thing with its value, the month of that value and its loan with the equity", () => {
      const [homeRow, carRow] = page().owned.rows;
      expect(homeRow).to.deep.include({ id: 11, kind: "home", name: "Home", value: 410000, valueWords: "value as of Nov 2026", equity: 162000 });
      expect(homeRow.loan).to.deep.equal({ accountId: 4, name: "Home loan", href: "/api/accounts/4" });
      expect(carRow).to.deep.include({ name: "2019 hatchback", valueWords: "value as of Oct 2026", equity: null, loan: null });
    });

    it("totals the group and offers the open loans as what paid for a thing", () => {
      const { owned } = page();
      expect(owned.total).to.equal(419500);
      expect(owned.loanChoices).to.deep.equal([{ id: 4, name: "Home loan" }]);
    });

    it("counts equity below zero when more is owed than the thing is worth", () => {
      const [homeRow] = page({ owned: [{ ...home, value: 200000 }] }).owned.rows;
      expect(homeRow.equity).to.equal(-48000);
    });

    it("keeps the household's month for a new thing's As of", () => {
      expect(page().owned.thisMonth).to.equal("2026-12");
    });
  });

  describe("what the loan owes after the payments since its statement (#2472)", () => {
    const paid = { loanPaidDates: { 9: "2026-12-03" } };

    it("counts equity against the same about figure the loan's page reads", () => {
      const [homeRow] = page(paid).owned.rows;
      const [card] = loanPage(paid).paidFor;
      expect(homeRow.equity).to.be.above(162000);
      expect(card.owed).to.be.below(248000);
      expect(card.equity).to.equal(homeRow.equity);
    });
  });

  describe("a thing whose loan is closed", () => {
    const closed = { ...homeLoan, closed_on: "2026-12-01" };

    it("names the loan as closed, counts no equity, and keeps it a choice so Save keeps the link", () => {
      const { owned } = page({ accounts: [checking, card, closed], loans: [] });
      expect(owned.rows[0]).to.deep.include({ equity: null });
      expect(owned.rows[0].loan).to.deep.include({ accountId: 4, name: "Home loan (closed)" });
      expect(owned.loanChoices).to.deep.equal([{ id: 4, name: "Home loan (closed)" }]);
    });
  });

  describe("the loan's page: What it paid for", () => {
    it("gives the thing's value, equity against what is owed, and when equity reaches the full value", () => {
      const [paid] = loanPage().paidFor;
      expect(paid).to.deep.include({ id: 11, name: "Home", value: 410000, valueWords: "value as of Nov 2026", owed: 248000, equity: 162000, equityPercent: 40 });
      expect(paid.payoff).to.match(/^Equity reaches the home's full value in [A-Z][a-z]{2} 20\d\d, when the loan is paid off, if the value holds\.$/);
    });

    it("asks for the loan's terms when there is no payoff month", () => {
      const [paid] = loanPage({ loans: [{ ...loanInput, payment: null }] }).paidFor;
      expect(paid.payoff).to.equal("Add the loan's rate and payment to see when equity reaches the home's full value.");
    });

    it("says equity is the full value once nothing is owed", () => {
      const clear = { ...homeLoan, calculated_balance: 0, latest_statement_balance: 0 };
      const [paid] = loanPage({ accounts: [checking, card, clear], loans: [{ ...loanInput, balance: 0 }] }).paidFor;
      expect(paid).to.deep.include({ owed: 0, equity: 410000, equityPercent: 100, payoff: "Nothing is owed, so equity is the home's full value." });
    });

    it("is empty on an account nothing was paid for by", () => {
      expect(buildAccountPage({ ...input(), accountId: 1, statements: [] }).paidFor).to.deep.equal([]);
    });
  });

  describe("two things paid for by one loan (#2614)", () => {
    const both = { owned: [home, { ...car, loan_account_id: 4 }] };

    it("reads equity once for the group: total value less what the loan owes, and no equity on either row", () => {
      const { rows, loanGroups } = page(both).owned;
      expect(rows.map((r) => r.equity)).to.deep.equal([null, null]);
      expect(rows[0].sharesLoanWith).to.deep.equal(["2019 hatchback"]);
      expect(rows[1].sharesLoanWith).to.deep.equal(["Home"]);
      expect(loanGroups).to.have.length(1);
      expect(loanGroups[0]).to.deep.include({ names: "Home and 2019 hatchback", value: 419500, owed: 248000, equity: 171500 });
      expect(loanGroups[0].loan).to.deep.include({ accountId: 4, name: "Home loan" });
    });

    it("keeps a thing alone on its loan reading its own equity, with no group", () => {
      const { rows, loanGroups } = page().owned;
      expect(rows[0].equity).to.equal(162000);
      expect(rows[0].sharesLoanWith).to.deep.equal([]);
      expect(loanGroups).to.deep.equal([]);
    });

    it("gives the loan's page one entry for the group, the same equity as Accounts", () => {
      const paidFor = loanPage(both).paidFor;
      expect(paidFor).to.have.length(1);
      expect(paidFor[0]).to.deep.include({ name: "Home and 2019 hatchback", value: 419500, owed: 248000, equity: 171500 });
      expect(paidFor[0].members.map((m) => m.id)).to.deep.equal([11, 12]);
      expect(paidFor[0].payoff).to.match(/^Equity reaches their full value in /);
      expect(paidFor[0].equity).to.equal(page(both).owned.loanGroups[0].equity);
    });

    it("counts a group's equity below zero when the loan owes more than they are worth", () => {
      const [group] = page({ owned: [{ ...home, value: 200000 }, { ...car, loan_account_id: 4, value: 10000 }] }).owned.loanGroups;
      expect(group.equity).to.equal(-38000);
    });

    it("reads no group equity once the loan is closed", () => {
      const closed = { ...homeLoan, closed_on: "2026-12-01" };
      const { rows, loanGroups } = page({ ...both, accounts: [checking, card, closed], loans: [] }).owned;
      expect(rows.map((r) => r.equity)).to.deep.equal([null, null]);
      expect(loanGroups).to.deep.equal([]);
    });
  });

  describe("a home's address and lookup links (#2693)", () => {
    const { homeLookupLinks } = require("../dist/services/ownedAssets");
    const withAddress = { ...home, address: "12 Elm St #4 & Co, Austin TX" };
    const rowOf = (asset) => page({ owned: [asset] }).owned.rows[0];

    it("gives a home with an address its address and a Zillow link, and no Redfin link (#2745)", () => {
      const row = rowOf(withAddress);
      expect(row.address).to.equal("12 Elm St #4 & Co, Austin TX");
      expect(row.lookups.map((l) => l.label)).to.deep.equal(["Zillow"]);
    });

    it("encodes the address into the link, so & and # and spaces stay part of it", () => {
      const links = homeLookupLinks("12 Elm St #4 & Co, Austin TX");
      expect(links).to.have.length(1);
      const [zillow] = links;
      const url = new URL(zillow.href);
      expect(url.protocol).to.equal("https:");
      expect(url.hash).to.equal("");
      expect(zillow.href).to.equal("https://www.zillow.com/homes/12-Elm-St-%234-%26-Co-Austin-TX_rb/");
    });

    it("gives no address and no links to a home without one, or to a car", () => {
      expect(rowOf(home).address).to.equal(null);
      expect(rowOf(home).lookups).to.deep.equal([]);
      expect(rowOf({ ...car, address: "1 Road" }).lookups).to.deep.equal([]);
    });
  });

  describe("a car's year, make and model and lookup links (#2694)", () => {
    const { carLookupLinks } = require("../dist/services/ownedAssets");
    const withVehicle = { ...car, vehicle_year: "2019", vehicle_make: "Honda", vehicle_model: "Civic" };
    const rowOf = (asset) => page({ owned: [asset] }).owned.rows[0];

    it("gives a car with a make its vehicle line and a KBB and an Edmunds link", () => {
      const row = rowOf(withVehicle);
      expect(row.vehicle).to.equal("2019 Honda Civic");
      expect(row.lookups.map((l) => l.label)).to.deep.equal(["KBB", "Edmunds"]);
    });

    it("links to the make/model/year page on each site, lowercased and encoded", () => {
      const [kbb, edmunds] = carLookupLinks({ year: "2022", make: "Honda", model: "Civic" });
      expect(kbb.href).to.equal("https://www.kbb.com/honda/civic/2022/");
      expect(edmunds.href).to.equal("https://www.edmunds.com/honda/civic/2022/");
      const [benz] = carLookupLinks({ year: "2019", make: "Mercedes-Benz", model: "C-Class" });
      expect(benz.href).to.equal("https://www.kbb.com/mercedes-benz/c-class/2019/");
      expect(carLookupLinks({ year: "2019", make: "Land Rover", model: "Range Rover & Co" })[0].href).to.equal("https://www.kbb.com/land-rover/range-rover-%26-co/2019/");
      for (const link of [kbb, edmunds]) expect(new URL(link.href).hash).to.equal("");
    });

    it("links as deep as the fields allow: make, then make/model, never a year without a model", () => {
      const both = (fields) => carLookupLinks({ year: "", make: "Honda", model: "", ...fields }).map((l) => l.href);
      expect(both({})).to.deep.equal(["https://www.kbb.com/honda/", "https://www.edmunds.com/honda/"]);
      expect(both({ model: "Civic" })).to.deep.equal(["https://www.kbb.com/honda/civic/", "https://www.edmunds.com/honda/civic/"]);
      expect(both({ year: "2022" })).to.deep.equal(["https://www.kbb.com/honda/", "https://www.edmunds.com/honda/"]);
    });

    it("drops a model made only of dots, so the path can't climb out of it", () => {
      expect(carLookupLinks({ year: "2022", make: "Honda", model: ".." })[0].href).to.equal("https://www.kbb.com/honda/");
    });

    it("drops . and .. parts of a make, so the path can't climb out of it", () => {
      expect(carLookupLinks({ year: "", make: "..", model: "" })).to.deep.equal([]);
      expect(carLookupLinks({ year: "", make: ". ..", model: "" })).to.deep.equal([]);
      const [kbb] = carLookupLinks({ year: "", make: ".. Honda .", model: "" });
      expect(kbb.href).to.equal("https://www.kbb.com/honda/");
    });

    it("has no links without a make, and shows a lone year or model as the vehicle line", () => {
      expect(carLookupLinks({ year: "2019", make: "", model: "Civic" })).to.deep.equal([]);
      const row = rowOf({ ...car, vehicle_year: "2019", vehicle_make: null, vehicle_model: null });
      expect(row.vehicle).to.equal("2019");
      expect(row.lookups).to.deep.equal([]);
    });

    it("gives no vehicle and no links to a car without details, or to a home", () => {
      expect(rowOf(car).vehicle).to.equal(null);
      expect(rowOf(car).lookups).to.deep.equal([]);
      expect(rowOf({ ...home, vehicle_make: "Honda" }).lookups).to.deep.equal([]);
    });
  });

  describe("each row's rate (#2611)", () => {
    const defaults = { ownedRateDefaults: { home: 3, car: -15, other: 0 } };

    it("says the kind's default as a fact: a home grows, a car loses, anything else holds", () => {
      const rows = page({ ...defaults, owned: [home, car, { ...car, id: 13, kind: "other", name: "Boat" }] }).owned.rows;
      expect(rows.map((row) => row.rate.words)).to.deep.equal(["Grows 3% a year, the default", "Loses 15% a year, the default", "Holds its value, the default"]);
      expect(rows[1].rate).to.deep.include({ rate: -15, isDefault: true, own: null, defaultRate: -15, kindWords: "cars" });
    });

    it("says a thing's own rate without the default, and keeps the recorded value and month", () => {
      const [homeRow, carRow] = page({ ...defaults, owned: [{ ...home, growth_rate: 4.5 }, { ...car, growth_rate: 0 }] }).owned.rows;
      expect(homeRow.rate).to.deep.include({ rate: 4.5, isDefault: false, own: 4.5, words: "Grows 4.5% a year" });
      expect(carRow.rate.words).to.equal("Holds its value");
      expect(homeRow).to.deep.include({ value: 410000, valueWords: "value as of Nov 2026" });
    });
  });
});
