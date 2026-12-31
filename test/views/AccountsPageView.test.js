// Accounts A1 (#2469): answer card, search + Add account + ⋯, Show chips, groups by kind, compact rows, Closed folded.

const { expect } = require("chai");
const { generateAccountsView } = require("../../dist/views/AccountsView");
const { buildAccountsPage } = require("../../dist/services/accountsPage");

const TODAY = "2026-12-16";
const checking = { id: 1, name: "Everyday Checking", account_type: "cash", transaction_count: 32, total_balance: 8722.25 };
const card = {
  id: 3,
  name: "Rewards Card",
  account_type: "credit",
  transaction_count: 59,
  calculated_balance: -1418.01,
  latest_statement_date: "2026-12-02",
  latest_statement_balance: -1031.62,
  balance_discrepancy: 402.15,
};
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
const brokerage = { id: 5, name: "Brokerage", account_type: "investment", transaction_count: 3, total_balance: 23718.46 };
const oldChecking = { id: 6, name: "Old <Checking>", account_type: "cash", transaction_count: 12, total_balance: 0, closed_on: "2026-03-03" };
const accounts = [checking, card, loan, brokerage, oldChecking];

function page(overrides = {}) {
  return buildAccountsPage({
    accounts,
    balanceChecks: {},
    historyRanges: {},
    nextCardPayments: [],
    loans: [{ accountId: 4, name: "Home Loan", balance: -248412.37, annualRate: 6.25, payment: { label: "Home Mortgage", monthly: 1650 } }],
    show: "all",
    q: "",
    today: TODAY,
    ...overrides,
  });
}

function render(overrides = {}, viewOverrides = {}) {
  return generateAccountsView({ page: page(overrides), accounts, ...viewOverrides });
}

describe("AccountsView A1 (#2469)", () => {
  const html = render();

  describe("answer card", () => {
    it("says what the household owns, owes and is worth today, in whole dollars", () => {
      expect(html).to.include('data-testid="accounts-answer"');
      expect(html).to.match(/You own <span class="num"[^>]*>\$32,441<\/span> and owe <span class="num"[^>]*>\$249,830<\/span>\. Net worth today: <span class="num"[^>]*>-\$217,390<\/span>\./);
    });

    it("lists four facts in a <dl>: Cash, Investment, Cards, Loans", () => {
      const facts = [...html.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]);
      expect(facts).to.deep.equal(["Cash", "Investment", "Cards", "Loans"]);
      expect(html).to.include("No payment expected yet");
      expect(html).to.match(/Paid off around [A-Z][a-z]{2} 20\d\d/);
    });

  });

  describe("top bar", () => {
    it("is a search form holding only the search, then Add account as the one primary, and ⋯", () => {
      expect(html).to.match(/<form id="accounts-search-form"[^>]*role="search"/);
      const form = html.slice(html.indexOf('<form id="accounts-search-form"'), html.indexOf("</form>", html.indexOf('<form id="accounts-search-form"')));
      expect(form).to.include('data-testid="accounts-search"');
      expect(form).not.to.include("add-account");
      expect(form).not.to.include("More account actions");
      expect(html).to.include('data-testid="accounts-search"');
      expect(html).to.include('data-testid="add-account-toggle"');
      expect(html.match(/btn-primary/g).length, "primary buttons outside dialogs").to.be.at.least(1);
      expect(html).to.include('aria-label="More account actions"');
      expect(html).to.include('data-testid="accounts-seed"');
      expect(html).to.match(/data-testid="accounts-bank-connections"[^>]*>SimpleFIN connection</);
    });

    it("shows Show chips with counts, the chosen one pressed", () => {
      const chips = [...html.matchAll(/data-show="([a-z-]+)" aria-pressed="(true|false)">([^<]+) <span class="segment-count">(\d+)<\/span>/g)].map((m) => [m[1], m[2], m[3], m[4]]);
      expect(chips).to.deep.equal([
        ["all", "true", "All", "5"],
        ["needs-look", "false", "Needs a look", "1"],
        ["cash", "false", "Cash", "1"],
        ["cards", "false", "Cards", "1"],
        ["loans", "false", "Loans", "1"],
        ["investment", "false", "Investment", "1"],
        ["closed", "false", "Closed", "1"],
      ]);
    });
  });

  describe("groups and rows", () => {
    it("heads each kind with its count and its total in whole dollars, cents in the tooltip, Loans its own group", () => {
      const heads = [...html.matchAll(/data-testid="accounts-group-([a-z]+)"/g)].map((m) => m[1]);
      expect(heads).to.deep.equal(["cash", "cards", "loans", "investment"]);
      expect(html).to.match(/accounts-group-total"><span class="num" title="-\$1,418\.01">-\$1,418</);
      expect(html).to.match(/accounts-group-total"><span class="num" title="-\$248,412\.37">-\$248,412</);
    });

    it("names one state in words and shows both figures behind a gap as text", () => {
      expect(html).to.match(/data-testid="account-tag-3"[^>]*>[^<]*(<svg[^>]*>.*?<\/svg>)?\s*Off by \$402\.15 vs the Dec 2 statement</s);
      expect(html).to.include("Statement -$1,031.62 · the one before plus transactions since -$629.47");
      expect(html).not.to.match(/<[^>]+title="The statement says/);
    });

    it("offers Check only on a row with a gap", () => {
      expect(html).to.include('data-testid="account-check-3"');
      expect(html).not.to.include('data-testid="account-check-1"');
      expect(html).not.to.include('data-testid="account-check-4"');
    });

    it("links each row's transactions, filtered to the account", () => {
      expect(html).to.match(/href="\/api\/transactions\?accountId=1"[^>]*>32 transactions ›</);
    });

    it("puts Statements, Edit, Import older history, Close and Delete under the row's ⋯", () => {
      const row = html.slice(html.indexOf('data-account-id="1"'), html.indexOf('data-account-id="3"'));
      for (const testId of ["account-statements", "account-edit", "account-add-history-1", "account-close", "account-delete"]) {
        expect(row, testId).to.include(`data-testid="${testId}"`);
      }
      expect(row).to.include('aria-label="Other actions for Everyday Checking"');
    });

    it("turns Delete off with its reason while an account has transactions", () => {
      expect(html).to.include("It has transactions. Close it instead.");
    });

    it("drops the type badges, count tiles, purpose line and money-bag button", () => {
      expect(html).not.to.include("account-type-badge");
      expect(html).not.to.include("stats-bar");
      expect(html).not.to.include("💰");
      expect(html).not.to.include("purpose-line");
    });
  });

  describe("closed accounts", () => {
    it("fold into a Closed group with Reopen and the close day in words", () => {
      expect(html).to.match(/<details class="accounts-group accounts-closed" data-testid="accounts-section-closed">/);
      expect(html).to.match(/Closed <span class="accounts-group-count">1<\/span>/);
      expect(html).to.include("Closed Mar 3");
      expect(html).to.include('data-action="reopen-account"');
      expect(html).to.include("Old &lt;Checking&gt;");
    });

    it("open when Show is Closed", () => {
      expect(render({ show: "closed" })).to.match(/<details class="accounts-group accounts-closed" data-testid="accounts-section-closed" open>/);
    });
  });

  describe("dialogs", () => {
    it("keeps Create/Edit on createModal as a dialog", () => {
      expect(html).to.match(/id="accountModal" class="modal[^"]*" role="dialog" aria-modal="true" aria-labelledby="modalTitle"/);
    });

    it("confirms Delete in a named dialog with a danger button", () => {
      expect(html).to.match(/id="deleteAccountModal"[^>]*role="dialog"/);
      expect(html).to.include('data-testid="delete-account-name"');
      expect(html).to.match(/class="btn btn-danger"[^>]*data-testid="delete-account-submit"/);
    });
  });

  describe("each account's own page (#2470)", () => {
    it("opens from the row's name", () => {
      expect(html).to.match(/<a href="\/api\/accounts\/1" hx-get="\/api\/accounts\/1" hx-target="#main" hx-push-url="true"[^>]*data-testid="account-name-1"[^>]*>Everyday Checking<\/a>/);
    });

    it("leads Statements and a statement gap's Check to the page's statements", () => {
      const row = html.slice(html.indexOf('data-account-id="3"'), html.indexOf('data-account-id="4"'));
      expect(row).to.match(/<a href="\/api\/accounts\/3#account-statements"[^>]*role="menuitem"[^>]*data-testid="account-statements"/);
      expect(row).to.match(/<a href="\/api\/accounts\/3#account-statements"[^>]*data-testid="account-check-3"[^>]*>Check<\/a>/);
    });

    it("leaves no Statement Balances dialog or page-local modal CSS on the list", () => {
      expect(html).not.to.include("statementBalanceModal");
      expect(html).not.to.include("statement-balance");
      expect(html).not.to.match(/\.modal-actions\s*\{|\.modal-content\s*\{/);
    });
  });

  it("says why the list is empty when a search finds nothing", () => {
    expect(render({ q: "zzz" })).to.include("No account matches “zzz”.");
  });

  it("escapes HTML in the search query (#2769)", () => {
    const html = render({ q: '<img src=x onerror=alert(1)>' });
    expect(html).to.not.include("<img src=x");
    expect(html).to.include("&lt;img");
  });

  it("shows the first-account empty state with no accounts", () => {
    const empty = generateAccountsView({ page: page({ accounts: [], loans: [] }), accounts: [] });
    expect(empty).to.include('data-testid="accounts-first"');
    expect(empty).to.include('data-testid="add-account-toggle"');
    expect(empty).not.to.include('data-testid="accounts-answer"');
  });

  it("has no inline style attributes in its own markup", () => {
    const own = html.replace(/<svg class="row-icon-sprite"[^]*?<\/svg>/, "");
    expect(own).not.to.match(/<(?!svg)[a-z]+[^>]* style="/);
  });
});
