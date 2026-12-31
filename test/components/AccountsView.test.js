const { expect } = require("chai");

const { renderAccountsView: generateAccountsView } = require("../helpers/accountsView");

function makeBaseData(overrides = {}) {
  return {
    accounts: [],
    banks: [],
    ...overrides,
  };
}

describe("AccountsView", () => {
  describe("account types", () => {
    it("always offers cash, credit and investment", () => {
      const html = generateAccountsView(makeBaseData());

      expect(html).to.include("accountTypeCash");
      expect(html).to.include("accountTypeCredit");
      expect(html).to.include("accountTypeInvestment");
    });
  });

  describe("arriving from Import (#275)", () => {
    const account = {
      id: 1,
      name: "Checking",
      account_type: "cash",
      transaction_count: 0,
      current_balance: 0,
    };

    it("offers Continue import once an account exists", () => {
      const html = generateAccountsView(
        makeBaseData({ accounts: [account], fromImport: true }),
      );

      expect(html).to.match(
        /<a[^>]*href="\/api\/bank-import"[^>]*data-testid="continue-import"/,
      );
    });

    it("keeps the import context across the page's own reloads", () => {
      const html = generateAccountsView(makeBaseData({ fromImport: true }));

      expect(html).to.include('data-from="import"');
    });

    it("does not offer Continue import before an account exists", () => {
      const html = generateAccountsView(makeBaseData({ fromImport: true }));

      expect(html).to.not.include('data-testid="continue-import"');
    });

    it("does not offer Continue import when not arriving from Import", () => {
      const html = generateAccountsView(makeBaseData({ accounts: [account] }));

      expect(html).to.not.include('data-testid="continue-import"');
      expect(html).to.not.include('data-from="import"');
    });
  });

  describe("Add account (#1294)", () => {
    it("leads the search bar with Add account, SimpleFIN first and manual add in place", () => {
      const html = generateAccountsView(makeBaseData({ accounts: [{ id: 1, name: "Checking", account_type: "cash", transaction_count: 0 }] }));
      const bar = html.slice(html.indexOf('data-testid="accounts-bar"'), html.indexOf('data-testid="accounts-show"'));

      expect(bar).to.match(/class="btn btn-primary"[^>]*data-action="toggle-add-account"/);
      expect(bar).to.include('href="/api/import?option=sync"');
      expect(bar).to.match(/<button type="button"[^>]*create-account-btn[^>]*data-testid="add-account-manual"/);
      expect(bar).not.to.match(/>\s*Create Account\s*</);
      expect(html).to.include("/add-account-controller.js");
    });

    it("offers the same Add account on the empty page", () => {
      const html = generateAccountsView(makeBaseData());
      const empty = html.slice(html.indexOf('data-testid="accounts-first"'));

      expect(empty).to.match(/class="btn btn-primary"[^>]*data-action="toggle-add-account"/);
      expect(empty).to.include('data-testid="add-account-manual"');
    });

    it("offers to link a SimpleFIN account once a bank is connected", () => {
      const html = generateAccountsView(makeBaseData({ simpleFinConnected: true }));

      expect(html).to.include('href="/api/live-connections?manage=accounts"');
    });

    it("opens the Create Account dialog on arrival when asked", () => {
      expect(generateAccountsView(makeBaseData({ openCreate: true }))).to.include('data-open-create="true"');
      expect(generateAccountsView(makeBaseData())).not.to.include("data-open-create");
    });
  });
});
