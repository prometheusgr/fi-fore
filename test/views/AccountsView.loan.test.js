// Accounts: Loan is a type to pick, with the rate and planned payment Years projects it from (#1892).

const { expect } = require("chai");
const { renderAccountsView: generateAccountsView } = require("../helpers/accountsView");

const card = { id: 1, name: "Visa", account_type: "credit", transaction_count: 0, total_balance: -500 };
const loan = { ...card, id: 2, name: "Mortgage", total_balance: -200000, loan: { account_id: 2, annual_rate: 6.5, payment_forecast_id: 7 } };
const choices = [{ id: 7, label: "Home Mortgage", amount: -1650, frequency: "monthly" }];

describe("AccountsView loans (#1892)", () => {
  const html = generateAccountsView({ accounts: [card, loan], loanPaymentChoices: choices });

  it("offers Loan beside Cash, Credit and Investment", () => {
    expect(html).to.match(/<input type="radio" id="accountTypeLoan" name="account_type" value="loan"/);
  });

  it("asks for the loan's rate and planned payment, both optional", () => {
    expect(html).to.include('data-testid="loan-fields"');
    expect(html).to.match(/<label for="loanRate">Interest rate \(% a year\)<\/label>/);
    expect(html).to.match(/<input type="number" id="loanRate" name="annual_rate" min="0" max="99\.999" step="0\.001"/);
    expect(html).to.match(/<label for="loanPayment">Planned payment<\/label>/);
    expect(html).to.include('<option value="">None yet</option>');
    expect(html).to.include('<option value="7">Home Mortgage · $1,650.00 monthly</option>');
  });

  it("lists a loan under Loans and a card under Cards, with no type badge", () => {
    const loans = html.slice(html.indexOf('data-testid="accounts-group-loans"'), html.indexOf("</section>", html.indexOf('data-testid="accounts-group-loans"')));
    const cards = html.slice(html.indexOf('data-testid="accounts-group-cards"'), html.indexOf("</section>", html.indexOf('data-testid="accounts-group-cards"')));
    expect(loans).to.include("Mortgage");
    expect(cards).to.include("Visa");
    expect(cards).not.to.include("Mortgage");
    expect(html).not.to.match(/class="badge badge-/);
  });

  it("says when there is no recurring cash plan item to pick", () => {
    const none = generateAccountsView({ accounts: [loan], loanPaymentChoices: [] });
    expect(none).to.include("No recurring plan item paid from cash yet.");
  });
});
