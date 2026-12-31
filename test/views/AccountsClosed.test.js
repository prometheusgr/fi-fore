// Accounts can close an account with a date and reopen it; closed accounts fold into their own group (#1888, #2469).
const { expect } = require("chai");
const { renderAccountsView: generateAccountsView } = require("../helpers/accountsView");

const account = (extra) => ({ transaction_count: 3, total_balance: 0, ...extra });
const accounts = [
  account({ id: 1, name: "Checking", account_type: "cash", total_balance: 1000 }),
  account({ id: 2, name: "Old Savings", account_type: "cash", total_balance: 12, closed_on: "2026-10-15" }),
  account({ id: 3, name: "Visa", account_type: "credit", total_balance: -40 }),
];

const sectionOf = (html, testId, end) => {
  const start = html.indexOf(`data-testid="${testId}"`);
  if (start === -1) return "";
  return html.slice(start, html.indexOf(end, start));
};
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const rowOf = (html, id) => {
  const start = html.indexOf(`data-account-id="${id}"`);
  return html.slice(start, html.indexOf("</li>", start));
};

describe("Accounts: closed accounts (#1888, #2469)", function () {
  const html = generateAccountsView({ accounts, today: "2026-12-16" });

  it("renders the household's day as the Close dialog's default and latest date (#2449)", function () {
    const input = html.match(/<input[^>]*name="closed_on"[^>]*>/)[0];
    expect(input).to.include('data-today="2026-12-16"');
    expect(input).to.include('max="2026-12-16"');
  });

  it("keeps a closed account out of its open group and that group's total", function () {
    const cash = sectionOf(html, "accounts-group-cash", "</section>");

    expect(text(cash)).to.include("Checking");
    expect(text(cash)).not.to.include("Old Savings");
    expect(text(cash)).to.include("$1,000");
  });

  it("folds closed accounts into a Closed group with the close date in words, last balance and Reopen", function () {
    const closed = sectionOf(html, "accounts-section-closed", "</details>");

    expect(closed).to.match(/<summary[^>]*>Closed /);
    expect(text(closed)).to.include("Old Savings");
    expect(text(closed)).to.include("Closed Oct 15");
    expect(closed).not.to.include("2026-10-15<");
    expect(text(closed)).to.include("$12");
    expect(rowOf(html, 2)).to.match(/<button[^>]*data-action="reopen-account"[^>]*>Reopen<\/button>/);
  });

  it("offers Close on each open account, not on a closed one", function () {
    expect(html.match(/data-action="close-account"/g)).to.have.length(2);
    expect(rowOf(html, 1)).to.include('data-action="close-account"');
    expect(rowOf(html, 2)).not.to.include('data-action="close-account"');
  });

  it("asks for the close date in a dialog that says what closing changes", function () {
    expect(html).to.include('id="closeAccountModal"');
    expect(html).to.match(/<input type="date"[^>]*name="closed_on"[^>]*required/);
    expect(text(html)).to.include("Its history stays");
  });

  it("has no Closed group when nothing is closed", function () {
    const open = generateAccountsView({ accounts: accounts.filter((a) => !a.closed_on) });
    expect(open).not.to.include('data-testid="accounts-section-closed"');
  });

  it("names each row's actions menu after its account", function () {
    expect(html).to.include('aria-label="Other actions for Checking"');
    expect(html).to.include('aria-label="Other actions for Old Savings"');
  });

  it("wires Close and Reopen without inline handlers", function () {
    expect(html).not.to.match(/\son(click|change|submit)=/i);
  });
});
