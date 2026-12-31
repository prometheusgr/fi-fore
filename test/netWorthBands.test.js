// Year's net worth split by account (#2583): the largest accounts as their own bands, the rest as Other, what is owned and owed as bands of their own, summing to the net worth line.

const { expect } = require("chai");
const { buildNetWorthBands, MAX_ACCOUNT_BANDS } = require("../dist/services/netWorthBands");
const { ACCOUNT_COLOUR_SLOTS } = require("../dist/models/NetWorthBands");

function account(name, rate, extra = {}) {
  return { accountId: name.length, name, accountType: "cash", rate, isDefault: false, ...extra };
}

function projectionOf(accounts, balances, { owned = 0, cards = 0, loans = 0, cashLanding = 0, investmentLanding = 0 } = {}) {
  const years = balances.map((_, i) => 2026 + i);
  return {
    years,
    accountLedger: { accounts, cashLanding, investmentLanding },
    projections: balances.map((row, i) => ({
      year: years[i],
      accountBalances: row,
      accountGrowth: row.map((balance, j) => (i === 0 ? 0 : balance - balances[i - 1][j])),
      ownedValue: typeof owned === "function" ? owned(i) : owned,
      creditBalance: cards,
      loanBalance: loans,
      endNetWorth: row.reduce((a, b) => a + b, 0) + (typeof owned === "function" ? owned(i) : owned) + cards + loans,
    })),
  };
}

const sumAt = (bands, i) => bands.reduce((sum, band) => sum + band.values[i], 0);

describe("netWorthBands (#2583)", () => {
  it("draws each account as its own band when there are few, in the ledger's order", () => {
    const accounts = [account("Checking", 0.1), account("Savings", 4), account("Brokerage", 7, { accountType: "investment" })];
    const { bands } = buildNetWorthBands(projectionOf(accounts, [[1000, 5000, 9000], [2000, 5200, 9630]]));
    expect(bands.map((b) => [b.label, b.kind, b.slot])).to.deep.equal([
      ["Checking", "account", 0],
      ["Savings", "account", 1],
      ["Brokerage", "account", 2],
    ]);
    expect(bands[2].values).to.deep.equal([9000, 9630]);
  });

  it("keeps the largest accounts by their last year and folds the rest into Other", () => {
    const names = ["A", "BB", "CCC", "DDDD", "EEEEE", "FFFFFF"];
    const accounts = names.map((n) => account(n, 1));
    const last = [10, 600, 20, 500, 400, 30];
    const { bands, lines } = buildNetWorthBands(projectionOf(accounts, [last.map(() => 1), last]));
    expect(MAX_ACCOUNT_BANDS).to.equal(4);
    expect(bands.map((b) => b.label)).to.deep.equal(["BB", "DDDD", "EEEEE", "Other accounts (3)"]);
    expect(bands[3].kind).to.equal("other");
    expect(bands[3].slot).to.equal(null);
    expect(bands[3].values).to.deep.equal([3, 60]);
    expect(lines.filter((l) => l.kind === "account").map((l) => [l.label, l.band])).to.deep.equal([
      ["A", "other"],
      ["BB", "account-1"],
      ["CCC", "other"],
      ["DDDD", "account-3"],
      ["EEEEE", "account-0"],
      ["FFFFFF", "other"],
    ]);
  });

  it("ranks accounts by size, so a large negative balance keeps a band of its own", () => {
    const accounts = ["A", "BB", "CCC", "DDDD", "EEEEE"].map((n) => account(n, 1));
    const { bands } = buildNetWorthBands(projectionOf(accounts, [[1, 1, 1, 1, 1], [100, -5000, 200, 300, 50]]));
    expect(bands.map((b) => b.label)).to.deep.equal(["BB", "CCC", "DDDD", "Other accounts (2)"]);
  });

  it("leaves out an account that holds nothing in any year", () => {
    const accounts = [account("Checking", 0.1), { accountId: null, name: "Investments", accountType: "investment", rate: 7, isDefault: true }];
    const { bands, lines } = buildNetWorthBands(projectionOf(accounts, [[1000, 0], [2000, 0]], { investmentLanding: 1 }));
    expect(bands.map((b) => b.label)).to.deep.equal(["Checking"]);
    expect(lines.map((l) => l.label)).to.deep.equal(["Checking"]);
  });

  it("adds what is owned and what is owed as bands of their own, read year by year", () => {
    const accounts = [account("Checking", 0.1)];
    const { bands, lines } = buildNetWorthBands(projectionOf(accounts, [[1000], [2000], [3000]], { owned: (i) => 300000 - i * 1000, cards: -500, loans: -200000 }));
    expect(bands.map((b) => [b.label, b.kind])).to.deep.equal([
      ["Checking", "account"],
      ["Owned", "owned"],
      ["Owed", "owed"],
    ]);
    expect(bands[1].values).to.deep.equal([300000, 299000, 298000]);
    expect(bands[2].values).to.deep.equal([-200500, -200500, -200500]);
    const owned = lines.find((l) => l.kind === "owned");
    expect(owned.rate).to.equal(null);
    expect(owned.growth, "what the owned values gained or lost each year (#2611)").to.deep.equal([0, -1000, -1000]);
    expect(lines.find((l) => l.kind === "owed").growth).to.equal(null);
  });

  it("sums to the net worth line every year", () => {
    const names = ["A", "BB", "CCC", "DDDD", "EEEEE"];
    const accounts = names.map((n) => account(n, 2));
    const balances = [[1.5, 2.25, 3, 4, -50], [10.1, 20.2, 30.3, 40.4, -5.5]];
    const projection = projectionOf(accounts, balances, { owned: 25000.5, cards: -120.75, loans: -9000 });
    const { bands } = buildNetWorthBands(projection);
    projection.projections.forEach((row, i) => expect(sumAt(bands, i)).to.be.closeTo(row.endNetWorth, 1e-9));
  });

  it("lists each account's balance and the growth added each year, and says where the plan's money lands", () => {
    const accounts = [account("Checking", 0.1), account("Brokerage", 7, { accountType: "investment" })];
    const { lines } = buildNetWorthBands(projectionOf(accounts, [[1000, 9000], [1500, 9630]], { investmentLanding: 1 }));
    expect(lines.map((l) => [l.label, l.rate, l.balances, l.growth, l.lands])).to.deep.equal([
      ["Checking", 0.1, [1000, 1500], [0, 500], "cash"],
      ["Brokerage", 7, [9000, 9630], [0, 630], "investment"],
    ]);
  });

  describe("colour follows the account (#2613)", () => {
    const names = ["A", "BB", "CCC", "DDDD", "EEEEE", "FFFFFF"];
    const accounts = names.map((n) => account(n, 1));
    const slotsAt = (last) => Object.fromEntries(buildNetWorthBands(projectionOf(accounts, [last.map(() => 1), last])).bands.filter((b) => b.kind === "account").map((b) => [b.label, b.slot]));

    it("gives an account the same colour slot at two ranges that draw different accounts", () => {
      const short = slotsAt([10, 600, 20, 500, 400, 30]);
      const long = slotsAt([10, 20, 600, 500, 400, 30]);
      expect(Object.keys(short)).to.deep.equal(["BB", "DDDD", "EEEEE"]);
      expect(Object.keys(long)).to.deep.equal(["CCC", "DDDD", "EEEEE"]);
      expect(long.DDDD).to.equal(short.DDDD);
      expect(long.EEEEE).to.equal(short.EEEEE);
    });

    it("never gives two drawn accounts one slot, whichever accounts are drawn", () => {
      for (let seed = 0; seed < 60; seed++) {
        const last = names.map((_, i) => ((seed * 7 + i * 13) % 11) * 100 + i + 1);
        const slots = Object.values(slotsAt(last));
        expect(new Set(slots).size, `seed ${seed}`).to.equal(slots.length);
        expect(Math.max(...slots)).to.be.below(ACCOUNT_COLOUR_SLOTS);
      }
    });
  });

  describe("whole-dollar rows add to the net worth (#2613)", () => {
    it("rounds the rows of a year by largest remainder so they add to the rounded net worth", () => {
      const accounts = [account("A", 1), account("B", 1), account("C", 1)];
      const { lines } = buildNetWorthBands(projectionOf(accounts, [[10.4, 10.4, 10.4], [20.3, 20.3, 20.3]], { owned: 0.2 }));
      expect(lines.map((l) => l.whole[0])).to.deep.equal([11, 10, 10, 0]);
      expect(lines.reduce((sum, l) => sum + l.whole[0], 0)).to.equal(Math.round(10.4 * 3 + 0.2));
      expect(lines.reduce((sum, l) => sum + l.whole[1], 0)).to.equal(Math.round(20.3 * 3 + 0.2));
    });

    it("adds every year exactly, with an Owed row below zero", () => {
      const accounts = [account("A", 1), account("B", 1), account("C", 1), account("D", 1)];
      const rows = Array.from({ length: 12 }, (_, i) => [1000.37 + i * 3.31, 2000.49 + i * 1.77, 333.33 * (i + 1), 77.77 + i]);
      const projection = projectionOf(accounts, rows, { owned: (i) => 5000.55 + i * 0.5, cards: -1234.56 });
      const { lines } = buildNetWorthBands(projection);
      projection.projections.forEach((row, i) => {
        expect(lines.reduce((sum, l) => sum + l.whole[i], 0)).to.equal(Math.round(row.endNetWorth));
        lines.forEach((l) => expect(Math.abs(l.whole[i] - l.balances[i])).to.be.below(1));
      });
    });
  });
});
