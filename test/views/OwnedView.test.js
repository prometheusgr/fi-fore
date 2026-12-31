// What the household owns (#2501): the Owned group on Accounts, rows that edit in place, and What it paid for on the loan's page.

const { expect } = require("chai");
const { generateAccountsView } = require("../../dist/views/AccountsView");
const { generateAccountPageView } = require("../../dist/views/accounts/AccountPage");
const { buildAccountsPage } = require("../../dist/services/accountsPage");
const { buildAccountPage } = require("../../dist/services/accountPage");

const TODAY = "2026-12-16";
const checking = { id: 1, name: "Checking", account_type: "cash", transaction_count: 3, total_balance: 44668 };
const homeLoan = {
  id: 4,
  name: "Home <loan>",
  account_type: "credit",
  transaction_count: 0,
  calculated_balance: -248000,
  latest_statement_date: "2026-11-30",
  latest_statement_balance: -248000,
  balance_discrepancy: 0,
  loan: { account_id: 4, annual_rate: 5.25, payment_forecast_id: 9 },
};
const loanInput = { accountId: 4, name: "Home <loan>", balance: -248000, annualRate: 5.25, payment: { label: "Home Mortgage", monthly: 1650 }, paymentForecastId: 9 };
const home = { id: 11, kind: "home", name: "Home", value: 410000, value_month: "2026-11", loan_account_id: 4 };
const car = { id: 12, kind: "car", name: "2019 <hatchback>", value: 9500, value_month: "2026-10", loan_account_id: null };

const base = { accounts: [checking, homeLoan], balanceChecks: {}, nextCardPayments: [], loans: [loanInput], today: TODAY };
const accountsHtml = (owned = [home, car]) => generateAccountsView({ page: buildAccountsPage({ ...base, owned, show: "all", q: "" }) });
const loanHtml = (owned = [home, car], overrides = {}) =>
  generateAccountPageView({ page: buildAccountPage({ ...base, owned, accountId: 4, statements: [], ...overrides }), rows: [], holdings: [], loanPaymentChoices: [] });

const between = (html, start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));

describe("Owned things in Accounts (#2501)", () => {
  describe("the answer card", () => {
    const html = accountsHtml();

    it("counts what is owned in net worth and says so in one line, with no line that the home isn't counted", () => {
      expect(html).to.match(/You own <span class="num"[^>]*>\$464,168<\/span> and owe <span class="num"[^>]*>\$248,000<\/span>\. Net worth today: <span class="num"[^>]*>\$216,168<\/span>\./);
      expect(html).to.match(/data-testid="accounts-owned-note"[^>]*>Money <span class="num"[^>]*>\$44,668<\/span> and what you own <span class="num"[^>]*>\$419,500<\/span>, less <span class="num"[^>]*>\$248,000<\/span> owed\. What you own counts at the values you entered\./);
      expect(html).not.to.include("isn't an account");
    });

    it("gives Owned its own fact between the money and what is owed", () => {
      const facts = [...between(html, 'class="accounts-facts', "</dl>").matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]);
      expect(facts).to.deep.equal(["Cash", "Investment", "Owned", "Cards", "Loans"]);
    });

    it("says nothing about owned things until there are some", () => {
      expect(accountsHtml([])).not.to.include('data-testid="accounts-owned-note"');
    });
  });

  describe("the Owned group", () => {
    const html = accountsHtml();
    const group = between(html, 'data-testid="owned-group"', "</section>");

    it("comes after the answer card, ahead of the accounts, with Add something you own", () => {
      expect(html.indexOf('data-testid="accounts-answer"')).to.be.below(html.indexOf('data-testid="owned-group"'));
      expect(html.indexOf('data-testid="owned-group"')).to.be.below(html.indexOf('data-testid="accounts-bar"'));
      expect(group).to.match(/<h2[^>]*>Owned <span class="accounts-group-count">2<\/span>/);
      expect(group).to.match(/<button type="button" class="btn btn-secondary btn-sm"[^>]*data-action="owned-add"[^>]*>Add something you own<\/button>/);
    });

    it("reads a linked row's value, its month, a link to the loan and the equity", () => {
      const row = between(group, 'data-owned-id="11"', "</li>");
      expect(row).to.include(">Home<");
      expect(row).to.include("$410,000");
      expect(row).to.match(/value as of Nov 2026 · <a href="\/api\/accounts\/4"[^>]*data-testid="owned-loan-11"[^>]*>Home &lt;loan&gt; ›<\/a> · equity \$162,000/);
    });

    it("says a thing with no loan has none, its name escaped", () => {
      const row = between(group, 'data-owned-id="12"', "</li>");
      expect(row).to.include("2019 &lt;hatchback&gt;");
      expect(row).to.include("value as of Oct 2026 · no loan");
    });

    it("names a closed loan as closed, still linked, with no equity", () => {
      const closed = { ...homeLoan, closed_on: "2026-12-01" };
      const html = generateAccountsView({ page: buildAccountsPage({ ...base, accounts: [checking, closed], loans: [], owned: [home], show: "all", q: "" }) });
      const row = between(html, 'data-owned-id="11"', "</li>");
      expect(row).to.match(/value as of Nov 2026 · <a href="\/api\/accounts\/4"[^>]*>Home &lt;loan&gt; \(closed\) ›<\/a><\/span>/);
      expect(row).not.to.include("no loan</span>");
    });

    it("edits in place: value, as of and Paid for by, with Save, Cancel and Remove, hidden until Edit", () => {
      const row = between(group, 'data-owned-id="11"', "</li>");
      expect(row).to.match(/<button type="button" class="btn btn-secondary btn-sm" data-action="owned-edit"[^>]*aria-expanded="false"[^>]*>Edit<\/button>/);
      const form = between(row, '<form class="owned-form"', "</form>");
      expect(form).to.match(/<form[^>]*data-testid="owned-form-11"[^>]*hidden/);
      expect(form).to.match(/<input[^>]*type="number"[^>]*name="value"[^>]*value="410000"/);
      expect(form).to.match(/<input[^>]*type="month"[^>]*name="value_month"[^>]*value="2026-11"/);
      expect(form).to.match(/<select[^>]*name="loan_account_id"[^>]*><option value="">No loan<\/option><option value="4" selected>Home &lt;loan&gt;<\/option><option value="new">\+ New loan<\/option><\/select>/);
      expect(form).to.match(/<button type="submit" class="btn btn-primary btn-sm"[^>]*>Save<\/button>/);
      expect(form).to.include('data-action="owned-cancel"');
      expect(form).to.include('data-action="owned-remove"');
      expect(form).not.to.match(/onclick|onchange|confirm\(/);
    });

    it("adds with a kind, a name, its value as of this month and what paid for it", () => {
      const form = between(group, 'data-testid="owned-add-form"', "</form>");
      expect(form).to.match(/<select[^>]*name="kind"[^>]*><option value="home">Home<\/option><option value="car">Car<\/option><option value="other">Something else<\/option><\/select>/);
      expect(form).to.match(/<input[^>]*name="name"[^>]*required/);
      expect(form).to.match(/<input[^>]*type="month"[^>]*name="value_month"[^>]*value="2026-12"/);
      expect(form).to.include('<option value="">No loan</option>');
    });

    it("asks a home's Purchased month, pre-filled, and a car's none (#2695)", () => {
      const withDate = accountsHtml([{ ...home, purchase_month: "2018-06" }, car]);
      const homeForm = between(withDate, 'data-testid="owned-form-11"', "</form>");
      expect(homeForm).to.match(/<input[^>]*type="month"[^>]*name="purchase_month"[^>]*value="2018-06"/);
      expect(between(withDate, 'data-testid="owned-form-12"', "</form>")).not.to.include("purchase_month");
      expect(between(group, 'data-testid="owned-form-11"', "</form>")).to.match(/<input[^>]*name="purchase_month"[^>]*value=""/);
    });

    it("adds with an optional Purchased month, and a Term of 30, 25, 20 or 15 years that defaults to 30 (#2695)", () => {
      const form = between(group, 'data-testid="owned-add-form"', "</form>");
      expect(form).to.match(/<input[^>]*type="month"[^>]*name="purchase_month"/);
      expect(form).to.match(/<select[^>]*name="loan_term_years"[^>]*><option value="30" selected>30 years<\/option><option value="25">25 years<\/option><option value="20">20 years<\/option><option value="15">15 years<\/option><\/select>/);
      expect(form).to.include('data-testid="owned-payoff"');
    });

    it("invites the first thing when nothing is owned yet", () => {
      const empty = between(accountsHtml([]), 'data-testid="owned-group"', "</section>");
      expect(empty).to.include("Add a home, a car or anything else you own to count it in net worth.");
      expect(empty).to.include('data-action="owned-add"');
    });

    it("loads its controller", () => {
      expect(html).to.include('<script src="/owned-assets-controller.js"></script>');
    });
  });
});

describe("What it paid for, on the loan's page (#2501)", () => {
  const html = loanHtml();
  const card = between(html, 'data-testid="paid-for-11"', "</section>");

  it("names the thing, its value and month, with an Edit link to its row on Accounts", () => {
    expect(card).to.match(/<h3[^>]*>What it paid for: Home<\/h3>/);
    expect(card).to.include("$410,000");
    expect(card).to.match(/value as of Nov 2026 · <a href="\/api\/accounts#owned-11"[^>]*>Edit<\/a>/);
  });

  it("draws equity against what is owed, named for a screen reader, the figures in words beside it", () => {
    expect(card).to.match(/role="img" aria-label="Equity \$162,000 of \$410,000"/);
    expect(card).to.include("Equity $162,000 (40%)");
    expect(card).to.include("Owed $248,000");
    expect(card).to.match(/Equity reaches the home&#39;s full value in [A-Z][a-z]{2} 20\d\d, when the loan is paid off, if the value holds\./);
  });

  it("is only on the loan that paid for something", () => {
    expect(loanHtml([car])).not.to.include("What it paid for");
  });

  it("sits after the payoff", () => {
    expect(html.indexOf('data-testid="account-loan"')).to.be.below(html.indexOf('data-testid="paid-for-11"'));
  });
});

describe("An owned thing's rate on its row (#2611)", () => {
  const html = generateAccountsView({ page: buildAccountsPage({ ...base, owned: [home, { ...car, growth_rate: -8 }], ownedRateDefaults: { home: 3, car: -15, other: 0 }, show: "all", q: "" }) });
  const row = (id) => between(html, `id="owned-${id}"`, "</li>");

  it("reads the rate on a button that opens a labelled field in place, with Save and Cancel", () => {
    const homeRow = row(11);
    expect(homeRow).to.include('data-testid="owned-rate-11"');
    expect(homeRow).to.match(/data-action="owned-rate-edit" aria-expanded="false" aria-controls="owned-rate-edit-11">Grows <b>3% a year, the default<\/b>/);
    expect(homeRow).to.include('<label for="owned-rate-input-11">Gains or loses</label>');
    expect(homeRow).to.match(/id="owned-rate-input-11"[^>]*name="growth_rate" value=""[^>]*min="-50" max="20"[^>]*placeholder="3"/);
    expect(homeRow).to.include("Leave it blank for the default for homes, +3% a year. Type a loss as a negative number.");
    expect(homeRow).to.match(/class="owned-rate-edit" id="owned-rate-edit-11" hidden/);
    expect(homeRow).to.include('data-action="owned-rate-cancel"');
  });

  it("fills the field with a thing's own rate", () => {
    const carRow = row(12);
    expect(carRow).to.include("Loses <b>8% a year</b>");
    expect(carRow).to.match(/name="growth_rate" value="-8"/);
    expect(carRow).to.include("Leave it blank for the default for cars, \u221215% a year.");
  });

describe("Two things paid for by one loan (#2614)", () => {
  const both = [home, { ...car, loan_account_id: 4 }];
  const text = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

  it("reads equity once on Accounts, as a group line, and leaves the rows without equity", () => {
    const html = accountsHtml(both);
    const group = between(html, 'data-testid="owned-loan-group-4"', "</li>");
    expect(text(group)).to.include("Home and 2019 &lt;hatchback&gt;: worth $419,500 together, Home &lt;loan&gt; › owes $248,000, equity $171,500");
    expect(between(html, 'data-testid="owned-facts-11"', "</span>")).to.include("shared with 2019 &lt;hatchback&gt;");
    expect(between(html, 'data-testid="owned-facts-11"', "</span>")).not.to.include("equity");
  });

  it("keeps a thing alone on its loan reading its own equity, with no group line", () => {
    const html = accountsHtml();
    expect(html).not.to.include("owned-loan-group-4");
    expect(between(html, 'data-testid="owned-facts-11"', "</span>")).to.include("equity $162,000");
  });

  it("gives the loan's page one What it paid for, the things' values and the group's equity", () => {
    const html = loanHtml(both);
    expect(html.match(/data-testid="paid-for-\d+"/g)).to.have.length(1);
    expect(html).to.include("What it paid for: Home and 2019 &lt;hatchback&gt;");
    expect(html).to.include('data-testid="paid-for-edit-11"');
    expect(html).to.include('data-testid="paid-for-edit-12"');
    expect(text(html)).to.include("Equity $171,500 (41%)");
  });
});
});

