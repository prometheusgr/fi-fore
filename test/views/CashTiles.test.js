// Days' Cash tab: three tiles, each with its plan figure and a dashed still-to-come area (#2337).

const { expect } = require("chai");
const { generateCashTiles, generateCashTileLinks, getCashTilesStyles, CASH_TILE_ITEMS_SHOWN } = require("../../dist/views/days/CashTiles");
const { cashStatusCellTitle } = require("../../dist/models/CashStatusBreakdown");

const planRow = (label, amount, date, extra = {}) => ({ kind: "item", label, detail: null, date, amount, planned: null, ...extra });

const income = [planRow("Paycheck", 2500.01, "2026-12-31"), planRow("Paycheck", 2500.02, "2026-12-15")];
const expense = [
  planRow("Internet", -200, "2026-12-27", { detail: "Online Services" }),
  planRow("Mortgage", -1600, "2026-12-15", { detail: "Home Mortgage" }),
  planRow("Electric", -190, "2026-12-18", { detail: "Utilities" }),
];

function sum(rows) {
  return rows.reduce((total, row) => total + row.amount, 0);
}

function thisMonth(overrides = {}) {
  const projectionIncome = overrides.projectionIncome ?? income;
  const projectionExpense = overrides.projectionExpense ?? expense;
  return {
    currentMonth: "2026-12",
    today: "2026-12-12",
    accountBalances: {
      cash: { actual: 12345.6, forecast: 0 },
      credit: { actual: -640.25, forecast: 0 },
      investment: { actual: -120.75, forecast: 0 },
    },
    priorMonthCashBalance: 11746.1,
    cashChurnData: { totalInflows: 3000, totalOutflows: -2400.5, inflowCount: 2, outflowCount: 20 },
    cashForecastData: {
      incomeTotal: 8000.03,
      expenseTotal: -4000.5,
      incomeItemCount: 3,
      expenseItemCount: 9,
      projectionBasis: "remaining",
      projectionIncomeTotal: sum(projectionIncome),
      projectionExpenseTotal: sum(projectionExpense),
    },
    accountTypes: ["cash", "credit", "investment"],
    rows: { churn: [], plan: { income: [], expense: [], projectionIncome, projectionExpense } },
    ...overrides.data,
  };
}

function lastMonth() {
  return thisMonth({
    projectionIncome: [],
    projectionExpense: [],
    data: { currentMonth: "2026-11", cashForecastData: { incomeTotal: 9000, expenseTotal: -12000, incomeItemCount: 1, expenseItemCount: 1, projectionBasis: "closed" } },
  });
}

// One tile's HTML, from its opening tag to the next tile.
function tile(html, name) {
  const own = html.indexOf(`data-testid="cash-tile-${name}"`);
  const next = /<section class="cash-tile /g;
  next.lastIndex = own;
  const found = next.exec(html);
  return html.slice(html.lastIndexOf("<section", own), found ? found.index : undefined);
}

const itemNames = (html) => [...html.matchAll(/class="cash-tile-item-name"[^>]*>([^<]*)</g)].map((m) => m[1]);

describe("Days Cash tiles (#2337)", () => {
  it("shows Money in so far, Money out so far and Cash now, each with its plan figure", () => {
    const html = generateCashTiles(thisMonth());

    expect(tile(html, "in")).to.include("Money in so far").and.include("+$3,000.00").and.include("of +$8,000.03 planned");
    expect(tile(html, "out")).to.include("Money out so far").and.include("-$2,400.50").and.include("of -$4,000.50 planned");
    expect(tile(html, "cash")).to.include("Cash now").and.include("$12,345.60").and.include("as of Dec 12");
  });

  it("works the starting cash back from current cash and the month's net when no prior balance is recorded (#1405)", () => {
    const html = generateCashTiles(thisMonth({ data: { priorMonthCashBalance: null } }));

    // 12,345.60 - (3,000.00 - 2,400.50)
    expect(html).to.match(/Started Dec 1 at <button[^>]*data-testid="starting-cash-open"[^>]*>\$11,746\.10</);
  });

  it("puts the month's starting cash in the subtitle", () => {
    expect(generateCashTiles(thisMonth())).to.match(/Started Dec 1 at <button[^>]*>\$11,746\.10<\/button>/);
  });

  it("lists each still-to-come item by date under its total, with icon, date, name and amount", () => {
    const html = generateCashTiles(thisMonth());
    const out = tile(html, "out");

    expect(out).to.include("Still to come").and.include("-$1,990.00");
    expect(itemNames(out)).to.deep.equal(["Mortgage", "Electric", "Internet"]);
    expect(out).to.include("Dec 15").and.include("-$1,600.00");
    expect(out).to.match(/class="cash-tile-item-icon"[^>]*>\s*<svg/);
    expect(itemNames(tile(html, "in"))).to.deep.equal(["Paycheck", "Paycheck"]);
    expect(tile(html, "in")).to.include("+$5,000.03");
  });

  it("lists items with no known day after the dated ones", () => {
    const projectionExpense = [planRow("Groceries", -400, null, { kind: "budget" }), ...expense];
    const out = tile(generateCashTiles(thisMonth({ projectionExpense })), "out");

    expect(itemNames(out)).to.deep.equal(["Mortgage", "Electric", "Internet", "Groceries"]);
  });

  it(`lists ${CASH_TILE_ITEMS_SHOWN} items, then a link to the rest`, () => {
    expect(CASH_TILE_ITEMS_SHOWN).to.equal(5);
    const projectionExpense = Array.from({ length: 8 }, (_, i) => planRow(`Bill ${i + 1}`, -10, `2026-12-${String(13 + i).padStart(2, "0")}`));
    const out = tile(generateCashTiles(thisMonth({ projectionExpense })), "out");

    expect(itemNames(out)).to.have.length(5);
    expect(out).to.match(/<button[^>]*data-testid="remaining-expense-more"[^>]*>\+ 3 more<\/button>/);
    expect(out).to.include("cell=remaining-expense");
  });

  it("says where Cash now ends the month and how far that is from the plan", () => {
    const cash = tile(generateCashTiles(thisMonth()), "cash");
    // 12,345.60 + 5,000.03 - 1,990 = 15,355.63; plan 11,746.10 + 3,999.53 = 15,745.63
    expect(cash).to.include("Month ends at").and.include("$15,355.63");
    expect(cash).to.match(/\$390\.00 under the plan of <button[^>]*>\$15,745\.63</);
  });

  it("says over the plan when the month ends above it", () => {
    const cash = tile(generateCashTiles(thisMonth({ projectionIncome: [planRow("Bonus", 20000, "2026-12-20")] })), "cash");

    expect(cash).to.match(/over the plan of <button[^>]*>\$15,745\.63</);
  });

  it("draws planned figures dashed and lighter, actuals solid", () => {
    const html = generateCashTiles(thisMonth());
    const css = getCashTilesStyles();

    expect(html).to.match(/class="cash-tile-to-come[^"]*"/);
    expect(css).to.match(/\.cash-tile-to-come \{[^}]*border-top: 2px dashed/);
    expect(css).to.match(/\.cash-tile-to-come \{[^}]*background: var\(--page-bg\)/);
    expect(html).to.match(/class="cash-tile-come-total[^"]*is-forecast/);
  });

  it("shows no still-to-come area for a past month", () => {
    const html = generateCashTiles(lastMonth());

    expect(html).not.to.include("cash-tile-to-come");
    expect(html).not.to.include("Still to come");
    expect(html).not.to.include("dashed = still to come");
    expect(tile(html, "cash")).to.include("Cash at month end");
    expect(tile(html, "cash")).to.include('data-testid="planned-eom-open"');
  });

  it("marks money out red only when it is over plan", () => {
    const within = generateCashTiles(lastMonth());
    const over = generateCashTiles({ ...lastMonth(), cashChurnData: { totalInflows: 8450, totalOutflows: -13000, inflowCount: 1, outflowCount: 1 } });

    expect(tile(within, "out")).not.to.include("Over plan");
    expect(tile(within, "out")).not.to.include("cash-tile-over");
    expect(tile(over, "out")).to.include("Over plan").and.include("cash-tile-over");
    expect(tile(over, "in")).not.to.include("cash-tile-over");
  });

  it("flags cash below zero, now or at month end", () => {
    const overdrawn = thisMonth({ data: { accountBalances: { cash: { actual: -420, forecast: 0 }, credit: { actual: 0, forecast: 0 }, investment: { actual: 0, forecast: 0 } } } });
    const cash = tile(generateCashTiles(overdrawn), "cash");

    expect(cash).to.include("cash-tile-below").and.include("Below zero");
    expect(tile(generateCashTiles(thisMonth()), "cash")).not.to.include("Below zero");
  });

  it("says a past month's money in and out without so far", () => {
    const html = generateCashTiles(lastMonth());

    expect(tile(html, "in")).to.include(">Money in<").and.not.include("so far");
    expect(tile(html, "out")).to.include(">Money out<");
  });

  it("marks an item past its due day", () => {
    const projectionExpense = [planRow("Rent", -2000, "2026-12-01", { overdue: true })];
    const out = tile(generateCashTiles(thisMonth({ projectionExpense })), "out");

    expect(out).to.match(/<li class="cash-tile-item" data-overdue="true"[^>]*>/);
    expect(out).to.include("was due Dec 1, not matched yet");
  });

  it("says past due in words, in the item and its name's hover title, not only in colour (#2366)", () => {
    const projectionExpense = [planRow("Rent", -2000, "2026-12-01", { overdue: true })];
    const out = tile(generateCashTiles(thisMonth({ projectionExpense })), "out");

    expect(out).to.match(/<span class="sr-only">past due: <\/span>/);
    expect(out).to.match(/class="cash-tile-item-name" title="Rent was due Dec 1, not matched yet"/);
  });

  it("says nothing of past due on an item that is not", () => {
    const out = tile(generateCashTiles(thisMonth()), "out");

    expect(out).not.to.include("past due");
  });

  it("does not say cards owe $0.00", () => {
    const data = thisMonth();
    const html = generateCashTiles({ ...data, accountBalances: { ...data.accountBalances, credit: { actual: 0, forecast: 0 } } });

    expect(html).not.to.include("cards owe").and.not.to.include("cards in credit");
    expect(html).to.include("investment");
  });

  describe("the notes under the tiles leave out what the tiles say (#2366)", () => {
    const withAsOf = (asOf) => generateCashTiles({ ...thisMonth(), freshness: { asOf, stale: [] } });

    it("drops Current cash as of when it is today, which Cash now already says", () => {
      expect(withAsOf("2026-12-12")).not.to.include("Current cash as of");
    });

    it("keeps it when the newest data is older than today", () => {
      expect(withAsOf("2026-12-08")).to.include("Current cash as of");
    });
  });

  it("leaves out a balance the data does not carry", () => {
    const data = { ...thisMonth(), accountBalances: { cash: { actual: 10, forecast: 0 } } };

    expect(generateCashTiles(data)).to.include("Also: <button");
  });

  it("opens the month's plan from the month-end note", () => {
    const cash = tile(generateCashTiles(thisMonth()), "cash");

    expect(cash).to.match(/under the plan of <button[^>]*data-testid="planned-eom-open"[^>]*>\$15,745\.63<\/button>/);
  });

  it("names its tile in every button's accessible name", () => {
    const projectionExpense = Array.from({ length: 7 }, (_, i) => planRow(`Bill ${i}`, -10, null));
    const out = tile(generateCashTiles(thisMonth({ projectionExpense })), "out");

    for (const button of out.match(/<button[^>]*>/g)) expect(button).to.match(/aria-label="Money out so far/);
  });

  it("says an overdue card payment was expected and not seen, not unmatched", () => {
    const projectionExpense = [planRow("Card payment, Visa", -300, "2026-12-05", { kind: "card-payment", overdue: true })];
    const out = tile(generateCashTiles(thisMonth({ projectionExpense })), "out");

    expect(out).to.include("was expected Dec 5, not seen yet").and.not.include("not matched");
  });

  describe("an inferred card payment shows once, as a still-to-come item (#2365)", () => {
    const cardRow = (extra = {}) => planRow("Card payment, Visa", -300, "2026-12-25", { kind: "card-payment", detail: "Checking", card: { id: 9, name: "Visa" }, ...extra });
    const payment = { cardAccountId: 9, cardName: "Visa", sourceAccountName: "Checking", date: "2026-12-25", amount: 300 };

    it("links the card from the item and leaves no note under the tiles", () => {
      const html = generateCashTiles(thisMonth({ projectionExpense: [cardRow()], data: { cardPayments: [payment] } }));

      expect(tile(html, "out")).to.include('href="/api/accounts/9"').and.include('data-testid="inferred-card-payment-9"');
      expect(html).not.to.include("inferred-card-payments");
      expect(html.match(/>Card payment,/g)).to.have.length(1);
    });

    it("reads as a guess: ~ on the amount and (inferred) in words, as the breakdown dialog does", () => {
      const out = tile(generateCashTiles(thisMonth({ projectionExpense: [cardRow()] })), "out");

      expect(out).to.include("~-$300.00").and.match(/\(inferred\)/);
    });
  });

  it("says cards are in credit when they owe nothing", () => {
    const data = thisMonth();
    const html = generateCashTiles({ ...data, accountBalances: { ...data.accountBalances, credit: { actual: 50, forecast: 0 } } });

    expect(html).to.include("cards in credit $50.00").and.not.include("cards owe");
  });

  it("drops so far before a future month has begun", () => {
    const future = thisMonth({ data: { currentMonth: "2027-01", cashForecastData: { ...thisMonth().cashForecastData, projectionBasis: "plan" } } });
    const html = generateCashTiles(future);

    expect(html).not.to.include("so far");
    expect(tile(html, "in")).to.include(">Money in<").and.include("Still to come");
  });

  it("drops days remaining and average daily spend", () => {
    const html = generateCashTiles(thisMonth());

    expect(html).not.to.match(/days remaining/i);
    expect(html).not.to.match(/daily spend/i);
    expect(html).not.to.include("burn-rate");
  });

  it("keeps cards owe, investment and How it adds up as one muted line", () => {
    const html = generateCashTiles(thisMonth());
    const line = html.slice(html.indexOf('data-testid="cash-tiles-also"'));

    expect(line).to.match(/^data-testid="cash-tiles-also">Also: cards owe -\$640\.25 · investment -\$120\.75 · <button/);
    expect(line).to.include(">How it adds up</button>");
    expect(line).to.include("cell=actual-net");
  });

  it("leaves account types out of the muted line when the filter drops them", () => {
    const html = generateCashTiles({ ...thisMonth(), accountTypes: ["cash"] });

    expect(html).not.to.include("cards owe");
    expect(html).to.include("How it adds up");
  });

  it("opens every figure in the breakdown dialog", () => {
    const html = generateCashTiles(thisMonth());

    for (const cell of ["starting-cash", "actual-revenue", "actual-expense", "current-cash", "original-revenue", "original-expense", "remaining-revenue", "remaining-expense", "projected-eom", "actual-net"]) {
      expect(html).to.include(`data-testid="${cell}-open"`);
    }
    expect(html).to.include('id="cash-breakdown-modal"');
    expect(html).to.include('data-controller="cash-status"');
  });

  it("sets money in tabular figures, right-aligned", () => {
    const css = getCashTilesStyles();

    expect(css).to.match(/\.cash-tile-money \{[^}]*font-variant-numeric: tabular-nums/);
    expect(css).to.match(/\.cash-tile-money \{[^}]*text-align: right/);
    const html = generateCashTiles(thisMonth());
    expect(html).to.match(/class="cash-tile-item-amount cash-tile-money/);
  });

  it("leads with the tiles; notes such as a past-due item sit under them", () => {
    const projectionExpense = [planRow("Rent", -2000, "2026-12-01", { overdue: true }), ...expense];
    const html = generateCashTiles(thisMonth({ projectionExpense, data: { needsReviewHref: "/days?tab=review" } }));

    expect(html).to.include('data-testid="overdue-plan-items"');
    expect(html.indexOf('data-testid="cash-tiles"')).to.be.lessThan(html.indexOf('data-testid="overdue-plan-items"'));
  });

  describe("warns when the month's money out passes its starting cash (#2409)", () => {
    const churn = (totalOutflows, { start = 2000, inflows = 0, closed = false, cash = start + inflows + totalOutflows } = {}) => {
      const base = closed ? lastMonth() : thisMonth();
      return generateCashTiles({
        ...base,
        priorMonthCashBalance: start,
        cashChurnData: { totalInflows: inflows, totalOutflows, inflowCount: 0, outflowCount: 1 },
        accountBalances: { ...base.accountBalances, cash: { actual: cash, forecast: 0 } },
      });
    };

    it("warns when $2,000 start, $5,000 in and $6,500 out leave cash at $500 (timing can still go negative)", () => {
      expect(churn(-6500, { inflows: 5000 })).to.match(/<div class="alert alert-warning" data-testid="cash-churn-warning">Outflows exceed the cash on hand/);
    });

    it("stays quiet when cash now is below zero, since Below zero already says it", () => {
      expect(churn(-6500, { inflows: 1000, cash: -3500 })).to.not.include('data-testid="cash-churn-warning"');
    });

    it("stays quiet on a finished month, where timing no longer matters", () => {
      expect(churn(-6500, { inflows: 5000, closed: true })).to.not.include('data-testid="cash-churn-warning"');
    });

    it("stays quiet when the starting cash is unknown", () => {
      const base = thisMonth();
      const html = generateCashTiles({
        ...base,
        priorMonthCashBalance: null,
        cashChurnData: { totalInflows: 5000, totalOutflows: -5000, inflowCount: 1, outflowCount: 1 },
        accountBalances: { ...base.accountBalances, cash: { actual: 0, forecast: 0 } },
      });
      expect(html).to.not.include('data-testid="cash-churn-warning"');
    });

    it("stays quiet while money out is under starting cash, even when little is left", () => {
      expect(churn(-1900)).to.not.include('data-testid="cash-churn-warning"');
      expect(churn(-2000)).to.not.include('data-testid="cash-churn-warning"');
    });
  });

  it("carries none of the retired Cash Status grid (#2391)", () => {
    const css = getCashTilesStyles();
    const html = generateCashTiles(thisMonth());

    for (const gone of ["cash-math-card", "cash-row-label", "other-balance", "cash-below-zero", "data-depth", "@container cash-status", "inferred-card-payments"]) {
      expect(css, gone).to.not.include(gone);
      expect(html, gone).to.not.include(gone);
    }
    expect(css).to.not.include(".cash-churn-warning");
    expect(css).to.include(".cash-breakdown-total");
    expect(css).to.include(".cash-notes-more");
  });

  it("escapes plan item names", () => {
    const html = generateCashTiles(thisMonth({ projectionExpense: [planRow("<b>Rent</b>", -10, "2026-12-20")] }));

    expect(html).to.include("&lt;b&gt;Rent&lt;/b&gt;");
  });

  describe("the dialog a figure opens is titled with the figure's words (#2400)", () => {
    const future = () => thisMonth({ data: { currentMonth: "2027-01", cashForecastData: { ...thisMonth().cashForecastData, projectionBasis: "plan" } } });
    const months = { remaining: thisMonth(), closed: lastMonth(), plan: future() };

    for (const [basis, data] of Object.entries(months)) {
      it(`every ${basis}-month figure's label starts with its dialog title`, () => {
        const html = generateCashTiles(data);
        const openers = [...html.matchAll(/data-testid="([a-z-]+)-open"[^>]*aria-label="([^"]*): show what makes it"/g)];

        expect(openers.length).to.be.greaterThan(3);
        for (const [, cell, label] of openers) {
          const title = cashStatusCellTitle(cell, basis);
          const tileName = label.split(/[,:]/)[0].replace(" so far", "");
          if (/^(original|remaining)-/.test(cell)) expect(title.startsWith(tileName), `${cell}: ${label}`).to.equal(true);
          else if (cell === "projected-eom") expect(label, cell).to.include(title);
          else if (cell !== "planned-eom") expect(label.startsWith(title), `${cell}: ${label} vs ${title}`).to.equal(true);
        }
      });

      it(`each ${basis}-month tile is labelled with the title of the cell its figure opens`, () => {
        const html = generateCashTiles(data);

        for (const [name, cell] of [["in", "actual-revenue"], ["out", "actual-expense"], ["cash", "current-cash"]]) {
          const label = tile(html, name).match(/<div class="cash-tile-label">.*?<\/span>([^<]+)<\/div>/s)[1];
          expect(label).to.equal(cashStatusCellTitle(cell, basis));
        }
      });
    }

    it("titles an open month's still-to-come and plan cells in the tile's words", () => {
      expect(cashStatusCellTitle("actual-expense", "remaining")).to.equal("Money out so far");
      expect(cashStatusCellTitle("actual-expense", "closed")).to.equal("Money out");
      expect(cashStatusCellTitle("current-cash", "remaining")).to.equal("Cash now");
      expect(cashStatusCellTitle("projected-eom", "remaining")).to.equal("Month ends at");
      expect(cashStatusCellTitle("remaining-expense", "remaining")).to.equal("Money out still to come");
    });
  });

  describe("cash-accounts definition line (#2706)", () => {
    const LINE = "Money in and out count cash accounts: a card payment or a move to savings is money out.";

    it("Check-in › Cash says what Money out counts, once, in muted text", () => {
      const html = generateCashTiles(thisMonth());
      expect(html.split(LINE).length - 1).to.equal(1);
      expect(html).to.match(/class="cash-tiles-definition"[^>]*data-testid="cash-tiles-definition"/);
    });

    it("Home tiles carry the same line", () => {
      const html = generateCashTileLinks(thisMonth(), "/api/days?tab=cash");
      expect(html).to.include(LINE);
    });
  });
});
