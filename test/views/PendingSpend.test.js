// Days › Cash names the pending spend its posted-only figure leaves out (#1889).
const { expect } = require("chai");
const { generateCashTiles } = require("../../dist/views/days/CashTiles");

const MONTH = "2026-11";

const cashStatus = (extra = {}) => ({
  currentMonth: MONTH,
  accountBalances: {
    cash: { actual: 4210, forecast: 4210 },
    credit: { actual: 0, forecast: 0 },
    investment: { actual: 0, forecast: 0 },
  },
  priorMonthCashBalance: 4000,
  cashChurnData: { totalInflows: 500, totalOutflows: -290, inflowCount: 1, outflowCount: 3 },
  cashForecastData: { incomeTotal: 0, expenseTotal: 0, incomeItemCount: 0, expenseItemCount: 0 },
  accountTypes: ["cash"],
  today: "2026-11-30",
  ...extra,
});

const lineText = (html) => {
  const start = html.indexOf('data-testid="pending-spend"');
  if (start === -1) return "";
  return html.slice(start, html.indexOf("</ul>", start)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};

describe("Days › Cash pending spend line (#1889)", function () {
  it("names what one account leaves out, with its transaction count", function () {
    const html = generateCashTiles(cashStatus({ pendingSpend: [{ accountName: "Checking", amount: -300, count: 2 }] }));

    expect(html).to.include('data-testid="pending-spend-item"');
    expect(lineText(html)).to.include("Excludes $300.00 pending on Checking (2 transactions)");
  });

  it("says transaction in the singular for one", function () {
    const html = generateCashTiles(cashStatus({ pendingSpend: [{ accountName: "Checking", amount: -12.5, count: 1 }] }));

    expect(lineText(html)).to.include("Excludes $12.50 pending on Checking (1 transaction)");
  });

  it("gives each account its own line", function () {
    const html = generateCashTiles(
      cashStatus({
        pendingSpend: [
          { accountName: "Checking", amount: -300, count: 2 },
          { accountName: "Savings", amount: -40, count: 1 },
        ],
      }),
    );

    expect(html.match(/data-testid="pending-spend-item"/g)).to.have.length(2);
    expect(lineText(html)).to.include("Excludes $300.00 pending on Checking (2 transactions)");
    expect(lineText(html)).to.include("Excludes $40.00 pending on Savings (1 transaction)");
  });

  it("calls net pending money in pending deposits, not spend", function () {
    const html = generateCashTiles(cashStatus({ pendingSpend: [{ accountName: "Checking", amount: 50, count: 1 }] }));

    expect(lineText(html)).to.include("Excludes $50.00 pending deposits on Checking (1 transaction)");
  });

  it("escapes an account name", function () {
    const html = generateCashTiles(cashStatus({ pendingSpend: [{ accountName: "<b>Mine</b>", amount: -5, count: 1 }] }));

    expect(html).to.include("&lt;b&gt;Mine&lt;/b&gt;");
    expect(html).not.to.include("<b>Mine</b>");
  });

  it("shows nothing when no account has pending rows, or the data has none (CSV only)", function () {
    expect(generateCashTiles(cashStatus({ pendingSpend: [] }))).not.to.include("pending-spend");
    expect(generateCashTiles(cashStatus())).not.to.include("pending-spend");
  });

  it("changes no tile's number", function () {
    const cards = (html) => html.match(/class="[^"]*cash-tile-money[^"]*"[^>]*>[^<]*</g);
    const without = generateCashTiles(cashStatus());
    const withPending = generateCashTiles(cashStatus({ pendingSpend: [{ accountName: "Checking", amount: -300, count: 2 }] }));

    expect(cards(generateCashTiles(cashStatus()))).to.have.length.greaterThan(2);
    expect(cards(withPending)).to.deep.equal(cards(without));
  });
});
