// An account's own page (#2470): reading, four facts, statements with Add and Delete, latest three on the shared row.

const { expect } = require("chai");
const { generateAccountPageView } = require("../../dist/views/accounts/AccountPage");
const { buildAccountPage } = require("../../dist/services/accountPage");
const { NO_TRANSACTION_LABELS } = require("../../dist/models/Label");

const TODAY = "2026-12-16";
const card = {
  id: 3,
  name: "Rewards <Card>",
  account_type: "credit",
  transaction_count: 59,
  calculated_balance: -1418.01,
  latest_statement_date: "2026-12-02",
  latest_statement_balance: -1031.62,
  balance_discrepancy: 402.15,
};
const brokerage = { id: 5, name: "Brokerage", account_type: "investment", transaction_count: 3, total_balance: 23718.46 };
const spare = { id: 7, name: "Spare", account_type: "cash", transaction_count: 0, total_balance: 0 };
const oldChecking = { id: 6, name: "Old Checking", account_type: "cash", transaction_count: 12, total_balance: 0, closed_on: "2026-03-03" };

function page(accountId, overrides = {}) {
  return buildAccountPage({
    accountId,
    accounts: [card, brokerage, spare, oldChecking],
    balanceChecks: {},
    historyRanges: { 3: { earliest: "2025-06-03", latest: "2026-12-15" } },
    nextCardPayments: [],
    loans: [],
    statements: accountId === 3 ? [{ id: 12, account_id: 3, statement_date: "2026-12-02", balance: -1031.62, notes: "<b>December</b>" }] : [],
    today: TODAY,
    ...overrides,
  });
}

const txn = (id, description, amount) => ({
  transaction: { transaction_id: id, id, date: "2026-12-1" + id, description, amount, category: "Groceries", account: "Rewards Card", account_type: "credit" },
  status: { kind: "not-in-plan", reviewed: false },
  labels: NO_TRANSACTION_LABELS,
});

function render(accountId = 3, view = {}) {
  return generateAccountPageView({ page: page(accountId), rows: [txn(1, "GROCER", -42.5), txn(2, "FUEL", -30), txn(3, "CAFE", -4.25)], holdings: [], loanPaymentChoices: [], ...view });
}

describe("AccountPageView (#2470)", () => {
  const html = render();

  it("is a page named for the account, under Setup with Accounts in the nav", () => {
    expect(html).to.match(/<h1[^>]*>Rewards &lt;Card&gt;<\/h1>/);
    expect(html).to.match(/href="\/api\/setup" class="nav-item active"/);
  });

  it("reads what it owes and whether to trust it, in words", () => {
    expect(html).to.include('data-testid="account-reading"');
    expect(html).to.include("You owe $1,418.01. No payment is expected yet. That&#39;s $402.15 off the Dec 2 statement, so check its statements.");
  });

  it("gives four facts, the statement gap as text", () => {
    for (const id of ["account-fact-today", "account-fact-kind", "account-fact-bank", "account-fact-statement"]) expect(html).to.include(`data-testid="${id}"`);
    expect(html).to.include("Dec 2 · the one before plus transactions since: $629.47 owed · off by $402.15");
    expect(html).to.match(/class="account-fact is-attention" data-testid="account-fact-statement"/);
  });

  it("lists its statements with Add a statement and a named Delete", () => {
    expect(html).to.match(/<section[^>]*id="account-statements"/);
    expect(html).to.match(/data-action="statement-add"[^>]*aria-haspopup="dialog"[^>]*>Add a statement</);
    expect(html).to.match(/data-testid="account-statement"[^>]*data-statement-id="12"/);
    expect(html).to.include("&lt;b&gt;December&lt;/b&gt;");
    expect(html).to.include('aria-label="Delete the Dec 2 statement"');
  });

  it("adds a statement in a createModal dialog, dates in words", () => {
    expect(html).to.match(/id="statementModal" class="modal[^"]*" role="dialog" aria-modal="true" aria-labelledby="statementModalTitle"/);
    expect(html).to.match(/<input type="date"[^>]*name="statement_date"[^>]*max="2026-12-16"/);
    expect(html).to.include('data-testid="statement-date-words"');
  });

  it("says there are no statements yet", () => {
    expect(render(7)).to.include("No statements yet.");
  });

  it("shows the latest three on the shared row, with no row actions, and links the rest in Transactions", () => {
    expect(html.match(/data-testid="txn-row"/g)).to.have.lengthOf(3);
    expect(html).not.to.include('data-testid="row-other"' + ' aria-label="Other actions for GROCER"');
    expect(html).not.to.include('class="txn-row-pencil"');
    expect(html).to.match(/<a href="\/api\/transactions\?accountId=3"[^>]*data-testid="account-all-transactions"[^>]*>All 59 in Transactions ›<\/a>/);
  });

  it("shows its history range as a muted fact, with Import older history under ⋯", () => {
    expect(html).to.match(/data-testid="account-history"><svg[^]*?<\/svg> History Jun 2025 → today<\/p>/);
    expect(html).to.include('data-testid="account-add-history-3"');
    for (const id of ["account-edit", "account-close", "account-delete"]) expect(html).to.include(`data-testid="${id}"`);
  });

  it("offers Reopen and no Close on a closed account", () => {
    const old = render(6);
    expect(old).to.include('data-action="reopen-account"');
    expect(old).not.to.include('data-testid="account-close"');
  });

  it("shows an investment account's holdings", () => {
    const holdings = [{ accountId: 5, symbol: "EXM", description: "Example Corp", shares: 2, marketValue: 100 }];
    expect(render(5, { holdings })).to.include('data-testid="account-holdings-5"');
  });

  describe("a loan's payoff (#2472)", () => {
    const loan = {
      id: 4,
      name: "Home Loan",
      account_type: "credit",
      transaction_count: 0,
      calculated_balance: -248412.37,
      latest_statement_date: "2026-11-30",
      latest_statement_balance: -248412.37,
      balance_discrepancy: 0,
      loan: { account_id: 4, annual_rate: 6.25, payment_forecast_id: 9 },
    };
    const loanInput = { accountId: 4, name: "Home Loan", balance: -248412.37, annualRate: 6.25, payment: { label: "Home Mortgage", monthly: 1650 }, paymentForecastId: 9 };
    const renderLoan = (input = loanInput) =>
      generateAccountPageView({ page: page(4, { accounts: [loan], loans: [input], loanPaidDates: { 9: "2026-11-03" } }), rows: [], holdings: [], loanPaymentChoices: [] });
    const loanHtml = renderLoan();

    it("reads what is owed after the payment since the statement", () => {
      expect(loanHtml).to.include("You owe about $248,056 after the Dec 3 payment of $1,650 ($1,294 interest, $356 off the loan).");
    });

    it("draws what is owed at each year end until the payoff, named for a screen reader", () => {
      expect(loanHtml).to.match(/<section[^>]*id="account-loan"[^>]*aria-labelledby="account-loan-title"/);
      expect(loanHtml).to.include("At 6.25% and $1,650 a month it&#39;s paid off around Aug 2051.");
      const chart = loanHtml.match(/<svg class="account-payoff-chart"[^]*?<\/svg>/)[0];
      expect(chart).to.include('role="img"');
      expect(chart).to.match(/aria-label="Owed at each year end: 2026 \$248,412, 2039 \$\d{3},\d{3}, 2051 paid off"/);
      expect(chart.match(/<rect /g)).to.have.length(26);
      expect(loanHtml).to.match(/data-testid="account-payoff-labels"[^]*2026 · \$248,412[^]*2051 · paid off/);
    });

    it("edits the rate and payment from here", () => {
      expect(loanHtml).to.match(/<button type="button" class="btn btn-secondary btn-sm" data-action="loan-terms-edit" aria-haspopup="dialog" data-testid="loan-terms-edit">Change rate or payment<\/button>/);
    });

    it("asks for missing terms with the primary button and draws nothing", () => {
      const missing = renderLoan({ ...loanInput, annualRate: null });
      expect(missing).to.include("Add its rate for a payoff date.");
      expect(missing).to.match(/class="btn btn-primary btn-sm" data-action="loan-terms-edit"[^>]*>Add rate and payment</);
      expect(missing).not.to.include('data-testid="account-payoff-chart"');
    });

    it("is only on a loan's page", () => {
      expect(html).not.to.include('id="account-loan"');
    });
  });

  describe("a card's page takes over Credit View (#2471)", () => {
    const next = { cardAccountId: 3, cardName: "Rewards <Card>", sourceAccountId: 1, sourceAccountName: "Everyday Checking", month: "2026-12", date: "2026-12-25", amount: 1272.52 };
    const pattern = {
      status: "monthly-day",
      cardAccountId: 3,
      cardName: "Rewards <Card>",
      paymentDay: 25,
      earliestDay: 24,
      latestDay: 26,
      sourceAccountId: 1,
      sourceAccountName: "Everyday Checking",
      paymentCount: 6,
      lastPaymentDate: "2026-11-25",
    };
    const nextWithCycle = { ...next, statementCycle: { closeDay: 2, start: "2026-11-03", end: "2026-12-02" } };
    const later = { ...next, month: "2027-01", date: "2027-01-25", amount: 1100 };
    const cardInput = {
      months: [
        { month: "2026-09", spent: 1285.1, paid: 1483, charges: 20 },
        { month: "2026-12", spent: 510.47, paid: 0, charges: 8 },
      ],
      categories: [
        { name: "Groceries", amount: 236.04, bucket: "Needs" },
        { name: "Restaurants", amount: 95.05, bucket: "Wants" },
        { name: "<Gifts>", amount: 20, bucket: null },
      ],
      pattern,
      paymentsAhead: [nextWithCycle, later],
      handPlanned: [],
    };
    const cardHtml = generateAccountPageView({ page: page(3, { nextCardPayments: [nextWithCycle], card: cardInput }), rows: [], holdings: [], loanPaymentChoices: [] });
    const cardSection = cardHtml.slice(cardHtml.indexOf('data-testid="account-card"'), cardHtml.indexOf('data-testid="account-statements-section"'));

    it("says the next payment once, in the reading", () => {
      expect(cardHtml).to.include("You owe $1,418.01. The next payment, about $1,272.52, comes around Dec 25 from Everyday Checking.");
      const text = cardHtml.replace(/<[^>]+>/g, " ");
      expect(text.match(/1,272\.52/g)).to.have.lengthOf(1);
    });

    it("makes Plan this payment the page's one primary action, for this card's next payment", () => {
      const start = cardHtml.indexOf('data-testid="account-answer"');
      const answer = cardHtml.slice(start, cardHtml.indexOf("</section>", start));
      expect(answer).to.match(/<button type="button" class="btn btn-primary btn-sm" data-action="plan-card-payment" data-month="2026-12" data-amount="1272.52" data-notes="Credit Card Payment, Rewards &lt;Card&gt;"[^>]*>Plan this payment<\/button>/);
      expect(answer.match(/btn-primary/g)).to.have.lengthOf(1);
      expect(cardHtml).to.include('id="forecast-modal"');
    });

    it("draws spent and paid by month in two token colours, the planned payments dashed, named for a screen reader", () => {
      expect(cardSection).to.match(/<svg class="card-chart"[^>]*role="img"[^>]*aria-label="Spent and paid by month: Sep spent \$1,285\.10, paid \$1,483\.00; Oct nothing; Nov nothing; Dec spent \$510\.47 so far, \$1,272\.52 planned; Jan \$1,100\.00 planned; Feb nothing"/);
      expect(cardSection).to.match(/<rect class="is-spent"/);
      expect(cardSection).to.match(/<rect class="is-paid"/);
      expect(cardSection).to.match(/<rect class="is-plan"/);
      expect(cardHtml).to.match(/\.card-chart \.is-spent \{ fill: var\(--brand\); \}/);
      expect(cardHtml).to.match(/\.card-chart \.is-paid \{ fill: var\(--accent-border\); \}/);
      expect(cardHtml).to.match(/\.card-chart \.is-plan \{[^}]*stroke-dasharray/);
      expect(cardSection).to.match(/data-testid="card-chart-legend"[\s\S]*Spent[\s\S]*Paid[\s\S]*Planned/);
    });

    it("lists this month by category in its bucket's colour, never red", () => {
      expect(cardSection).to.match(/<h3[^>]*>December by category/);
      expect(cardSection).to.match(/data-testid="card-category" data-bucket="needs"[\s\S]*Groceries[\s\S]*\$236\.04/);
      expect(cardSection).to.include("card-bucket-wants");
      expect(cardSection).to.include("card-bucket-other");
      expect(cardSection).to.include("&lt;Gifts&gt;");
      expect(cardSection).not.to.match(/danger|bad-color|negative/);
      expect(cardHtml).to.match(/\.card-bucket-needs \{ fill: var\(--needs\); background: var\(--needs\); \}/);
    });

    it("keeps how the card is paid and the payments after the next one", () => {
      expect(cardSection).to.match(/data-testid="card-payment-pattern-3"[^>]*>Usually paid around the 25th \(24th to 26th\) from Everyday Checking \(from 6 payments\)</);
      expect(cardSection).to.match(/data-testid="card-statement-3"[^>]*>Statement closes around the 2nd; the next payment covers Nov 3 to Dec 2</);
      expect(cardSection).to.match(/data-testid="card-payments-later"[\s\S]*~\$1,100\.00[\s\S]*Jan 25, 2027 from Everyday Checking/);
    });

    it("has no month, card or range picker: the card is the page, the month is the chart", () => {
      expect(cardSection).not.to.include("<select");
      for (const id of ["month-filter", "card-filter", "months-filter"]) expect(cardHtml).not.to.include(`id="${id}"`);
    });

    it("is only on a card's page", () => {
      expect(render(5)).not.to.include('data-testid="account-card"');
    });
  });

  it("drives everything from the accounts controller, with no inline handlers or styles", () => {
    expect(html).to.match(/data-controller="accounts" data-page="account"/);
    expect(html).to.include('<script src="/accounts-controller.js"></script>');
    expect(html).not.to.match(/\son(click|change|submit)=/);
    const own = html.replace(/<svg class="row-icon-sprite"[^]*?<\/svg>/, "").replace(/<li class="txn-row[^>]*>/g, "");
    expect(own).not.to.match(/<(?!svg)[a-z]+[^>]* style="/);
  });

  describe("its growth rate in place (#2580)", () => {
    const grows = (growth_rate) =>
      render(5, { page: page(5, { growthDefaults: { cash: 4, investment: 7 }, accounts: [card, { ...brokerage, growth_rate }, spare, oldChecking] }) });

    it("shows the rate as a button that opens a labelled field in place, blank for the default", () => {
      const html = grows(null);
      expect(html).to.match(/data-testid="account-growth"/);
      expect(html).to.match(/<button type="button"[^>]*data-action="growth-edit"[^>]*aria-expanded="false"[^>]*>Grows <b>7% a year, the default<\/b>/);
      expect(html).to.match(/<label for="accountGrowthRate">Grows<\/label>/);
      expect(html).to.match(/<input id="accountGrowthRate"[^>]*name="growth_rate" value=""[^>]*min="0" max="20"/);
      expect(html).to.include("Leave it blank for the default for investment accounts, 7% a year.");
      expect(html).to.match(/data-action="growth-cancel"/);
    });

    it("fills the field with the account's own rate", () => {
      const html = grows(6.5);
      expect(html).to.include("Grows <b>6.5% a year</b>");
      expect(html).to.match(/name="growth_rate" value="6.5"/);
    });

    it("has no rate on a card's page", () => {
      expect(render(3)).not.to.include('data-testid="account-growth"');
    });
  });
});
