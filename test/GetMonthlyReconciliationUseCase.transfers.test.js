const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Monthly reconciliation and transfer legs (#806)", function () {
  this.timeout(30000);

  const types = ["cash", "credit", "investment"];
  let db, container, reconciliation, transfers;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("recon-transfers"));
    await db.waitUntilReady();
    container = ServiceContainer.forDatabase(db);
    reconciliation = container.get("reconciliationService");
    transfers = container.get("transferService");
    await db.runAsync("DELETE FROM categories");
    await db.runAsync("DELETE FROM accounts");
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1,'Checking','cash'),(2,'Card','credit')");
    await db.runAsync("INSERT INTO categories (id, name) VALUES (1,'Income'),(2,'Food')");
    await db.runAsync(`INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-02',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1),'Pay',3000,'Income'),
      ('2026-01-05',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1),'Shop',-100,'Food'),
      ('2026-01-09',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1),'CARD PAYMENT',-400,'Food')`);
  });

  after(async () => {
    await db.close();
  });

  const month = () => reconciliation.getMonthlyReconciliation("2026-01", types);
  const paymentId = async () =>
    Number((await db.allAsync("SELECT id FROM transactions WHERE description = 'CARD PAYMENT'"))[0].id);

  it("lists an unmarked payment as spending and in Needs Review", async () => {
    const r = await month();
    expect(r.unmatched_transactions.map((t) => t.description)).to.include("CARD PAYMENT");
    expect(r.summary.total_actual_expenses).to.equal(-500);
    expect(r.transfer_transactions).to.deep.equal([]);
  });

  it("moves a marked payment out of spending and Needs Review, and lists it with its other account", async () => {
    await transfers.markAsTransfer(await paymentId(), 2);
    const r = await month();
    expect(r.unmatched_transactions.map((t) => t.description)).to.not.include("CARD PAYMENT");
    expect(r.transactions.map((t) => t.description)).to.not.include("CARD PAYMENT");
    expect(r.summary.total_actual_expenses).to.equal(-100);
    expect(r.transfer_transactions).to.have.length(1);
    expect(r.transfer_transactions[0]).to.include({
      description: "CARD PAYMENT",
      amount: -400,
      other_account: "Card",
    });
  });

  it("brings it back after unmark", async () => {
    await transfers.unpair(await paymentId());
    const r = await month();
    expect(r.unmatched_transactions.map((t) => t.description)).to.include("CARD PAYMENT");
    expect(r.transfer_transactions).to.deep.equal([]);
  });
});
