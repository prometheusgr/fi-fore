// Transactions whose account name matches no account are named on Accounts, one click from linked (#1779).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { renderAccountsView: generateAccountsView } = require("./helpers/accountsView");
const { getTestDatabasePath, openStoredNameDatabase } = require("./helpers/testDatabase");

describe("Unlinked account names (#1779)", function () {
  this.timeout(15000);

  describe("AccountRepository.getUnlinkedAccountNames", () => {
    let db;

    afterEach(async () => {
      if (db) await db.close();
    });

    it("groups unlinked rows by name ignoring case and spaces, names each by its most common spelling, and skips blanks and linked rows", async () => {
      db = await openStoredNameDatabase("unlinked-account-names", `
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash');
        INSERT INTO transactions (date, account, description, amount, category) VALUES
          ('2026-01-01', 'Checking', 'Linked', -1, 'X'),
          ('2026-01-02', 'old savings', 'A', -1, 'X'),
          ('2026-01-03', 'Old Savings', 'B', -1, 'X'),
          ('2026-01-04', ' Old Savings ', 'C', -1, 'X'),
          ('2026-01-05', 'Gone Bank', 'D', -1, 'X'),
          ('2026-01-06', '', 'Blank', -1, 'X'),
          ('2026-01-07', NULL, 'Null', -1, 'X');
      `);

      expect(await new AccountRepository(db).getUnlinkedAccountNames()).to.deep.equal([
        { name: "Old Savings", count: 3 },
        { name: "Gone Bank", count: 1 },
      ]);
    });

    it("is empty once transactions name their account only by key", async () => {
      db = DatabaseManager.getTestInstance(getTestDatabasePath("unlinked-account-names-key-only"));
      await db.waitUntilReady();
      await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-01', NULL, 'No account', -1, 'X')");
      expect(await new AccountRepository(db).getUnlinkedAccountNames()).to.deep.equal([]);
    });
  });

  describe("Accounts page notice", () => {
    const someAccount = { id: 1, name: "Checking", account_type: "cash", transaction_count: 0, total_balance: 0 };
    const view = (unlinkedAccounts, accounts = [someAccount]) => generateAccountsView({ accounts, unlinkedAccounts });

    it("names each account with its count and a Create cash account button", () => {
      const html = view([{ name: "Old <Savings>", count: 3 }, { name: "Gone Bank", count: 1 }]);
      expect(html).to.include('data-testid="unlinked-accounts-notice"');
      expect(html).to.include("4 transactions name accounts you don't have yet");
      expect(html).to.include("Old &lt;Savings&gt; · 3 transactions");
      expect(html).to.match(/Gone Bank · 1 transaction\s*</);
      expect(html).to.match(/<button[^>]*class="btn btn-secondary btn-sm"[^>]*data-action="create-unlinked-account"[^>]*data-name="Old &lt;Savings&gt;"[^>]*>Create cash account<\/button>/);
      expect(html).to.not.match(/unlinked-accounts-notice"[^>]*role=/);
      expect(html).to.not.match(/onclick=/);
    });

    it("says one transaction in the singular", () => {
      expect(view([{ name: "Gone Bank", count: 1 }])).to.include("1 transaction names an account you don't have yet");
    });

    it("leaves a household with no accounts to Seed from Transactions", () => {
      expect(view([{ name: "Gone Bank", count: 1 }], [])).to.not.include("unlinked-accounts-notice");
    });

    it("shows nothing when there are none", () => {
      expect(view([])).to.not.include("unlinked-accounts-notice");
      expect(view(undefined)).to.not.include("unlinked-accounts-notice");
    });
  });
});
