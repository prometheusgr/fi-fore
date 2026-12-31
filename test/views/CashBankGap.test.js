// Days › Cash says when fi-fore's cash and the bank's balance differ, as a reading, never an instruction (#1886).
const { expect } = require("chai");
const { generateCashTiles } = require("../../dist/views/days/CashTiles");

const MONTH = "2026-11";

const cashStatus = (extra = {}) => ({
  currentMonth: MONTH,
  accountBalances: {
    cash: { actual: 4250, forecast: 4250 },
    credit: { actual: 0, forecast: 0 },
    investment: { actual: 0, forecast: 0 },
  },
  priorMonthCashBalance: 4000,
  cashChurnData: { totalInflows: 250, totalOutflows: 0, inflowCount: 1, outflowCount: 0 },
  cashForecastData: { incomeTotal: 0, expenseTotal: 0, incomeItemCount: 0, expenseItemCount: 0 },
  accountTypes: ["cash"],
  today: "2026-11-30",
  ...extra,
});

const lineText = (html) => {
  const start = html.indexOf('data-testid="cash-gap"');
  if (start === -1) return "";
  return html.slice(start, html.indexOf("</ul>", start)).replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
};

const gap = (extra = {}) => ({ accountId: 4, accountName: "Checking", fiFore: 4250, bank: 4000, pending: 0, unexplained: 250, ...extra });

describe("Days › Cash bank gap line (#1886)", function () {
  it("states both figures and how far apart they are", function () {
    const html = generateCashTiles(cashStatus({ cashGaps: [gap()] }));

    expect(lineText(html)).to.include("fi-fore $4,250.00 · bank $4,000.00 · $250.00 apart on Checking");
  });

  it("links the account's own page, where the check is (#2470)", function () {
    const html = generateCashTiles(cashStatus({ cashGaps: [gap()] }));

    expect(html).to.match(/<a href="\/api\/accounts\/4" hx-get="\/api\/accounts\/4"[^>]*data-testid="cash-gap-account"[^>]*>Checking<\/a>/);
  });

  it("names the pending the bank's figure includes, and the gap left after it", function () {
    const html = generateCashTiles(cashStatus({ cashGaps: [gap({ bank: 3900, pending: -100, unexplained: 250 })] }));

    expect(lineText(html)).to.include("fi-fore $4,250.00 · bank $3,900.00 including $100.00 pending · $250.00 apart on Checking");
  });

  it("says pending deposits when the pending is money in", function () {
    const html = generateCashTiles(cashStatus({ cashGaps: [gap({ bank: 4050, pending: 100, unexplained: 300 })] }));

    expect(lineText(html)).to.include("bank $4,050.00 including $100.00 pending deposits · $300.00 apart on Checking");
  });

  it("never reads $0.00 apart when pending was already imported as posted", function () {
    const html = generateCashTiles(cashStatus({ cashGaps: [gap({ fiFore: 4000, bank: 4000, pending: -100, unexplained: 100 })] }));

    expect(lineText(html)).to.include("fi-fore $4,000.00 · bank $4,000.00 including $100.00 pending · $100.00 apart on Checking");
  });

  it("lists each account in the order given", function () {
    const html = generateCashTiles(
      cashStatus({ cashGaps: [gap(), gap({ accountName: "Savings", fiFore: 1040, bank: 1000, unexplained: 40 })] }),
    );

    expect(lineText(html)).to.match(/apart on Checking.*apart on Savings/);
  });

  it("reads as a fact: no instruction to fix anything", function () {
    const text = lineText(generateCashTiles(cashStatus({ cashGaps: [gap()] })));

    expect(text).not.to.match(/fix|should|missing|check your/i);
  });

  it("escapes the account name", function () {
    const html = generateCashTiles(cashStatus({ cashGaps: [gap({ accountName: "<b>Joint</b>" })] }));

    expect(html).to.include("&lt;b&gt;Joint&lt;/b&gt;");
    expect(html).not.to.include("<b>Joint</b>");
  });

  it("is hidden with no gap", function () {
    expect(generateCashTiles(cashStatus({ cashGaps: [] }))).not.to.include('data-testid="cash-gap"');
    expect(generateCashTiles(cashStatus())).not.to.include('data-testid="cash-gap"');
  });

  it("changes no tile figure", function () {
    const cards = (html) => html.match(/class="[^"]*cash-tile-money[^"]*"[^>]*>[^<]*</g);
    expect(cards(generateCashTiles(cashStatus()))).to.have.length.greaterThan(2);
    expect(cards(generateCashTiles(cashStatus({ cashGaps: [gap()] })))).to.deep.equal(
      cards(generateCashTiles(cashStatus())),
    );
  });
});
