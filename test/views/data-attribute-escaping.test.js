const { expect } = require("chai");
const { renderAccountsView: generateAccountsView } = require("../helpers/accountsView");

// Stored names arrive from imports and restored backups (#649).
const NASTY = `Trader Joe's "produce" <script>alert(1)</script>`;

// A browser decodes entities inside an attribute value before `dataset` reads it.
const decodeAttribute = (value) =>
  value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

// Only a double-quoted attribute holding escaped JSON survives any stored name.
const readJsonAttribute = (html, attribute) => {
  const match = html.match(new RegExp(`${attribute}="([^"]*)"`));
  if (!match) {
    return undefined;
  }
  return JSON.parse(decodeAttribute(match[1]));
};

describe("JSON in data attributes survives an apostrophe (#649)", () => {
  it("keeps an account name intact in data-account on the account row (#2469)", () => {
    const account = {
      id: 7,
      name: NASTY,
      account_type: "cash",
      transaction_count: 3,
      calculated_balance: 100,
    };

    const html = generateAccountsView({ accounts: [account] });

    const row = readJsonAttribute(html.match(/<li[^>]*data-testid="account-row"[^>]*>/)[0], "data-account");

    expect(row.name).to.equal(NASTY);
  });
});

describe("Accounts list escapes the stored statement date (#825)", () => {
  it("does not emit markup from latest_statement_date", () => {
    const html = generateAccountsView({
      accounts: [
        {
          id: 1,
          name: "Checking",
          account_type: "cash",
          transaction_count: 0,
          calculated_balance: 0,
          latest_statement_date: "<img src=x onerror=alert(1)>",
          latest_statement_balance: 1,
        },
      ],
    });

    expect(html).to.not.include("<img src=x");
  });
});
