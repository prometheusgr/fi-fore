const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Monthly reconciliation transfer suggestions (#979)", function () {
  this.timeout(30000);

  let db, reconciliation, transfers;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("recon-transfer-suggestions"));
    await db.waitUntilReady();
    const container = ServiceContainer.forDatabase(db);
    reconciliation = container.get("reconciliationService");
    transfers = container.get("transferService");
    await db.runAsync("DELETE FROM accounts");
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1,'Checking','cash'),(2,'PayPal','cash')");
    await db.runAsync(`INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-09',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1),'To PayPal',-50,'Uncategorized'),
      ('2026-01-09',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('PayPal')) ORDER BY name = 'PayPal' DESC, id LIMIT 1),'From bank',50,'Uncategorized'),
      ('2026-02-09',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1),'Old out',-70,'Uncategorized'),
      ('2026-02-09',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('PayPal')) ORDER BY name = 'PayPal' DESC, id LIMIT 1),'Old in',70,'Uncategorized')`);
  });

  after(async () => {
    await db.close();
  });

  it("lists the month's suggestions only, then the auto-paired flag once paired", async () => {
    const types = ["cash", "credit", "investment"];
    let r = await reconciliation.getMonthlyReconciliation("2026-01", types);
    expect(r.transfer_suggestions).to.have.length(1);
    expect(r.transfer_suggestions[0].out.description).to.equal("To PayPal");

    const ids = (await db.allAsync("SELECT id FROM transactions WHERE date = '2026-01-09' ORDER BY id")).map((x) =>
      Number(x.id),
    );
    await transfers.pair(ids[0], ids[1], true);
    r = await reconciliation.getMonthlyReconciliation("2026-01", types);
    expect(r.transfer_suggestions).to.deep.equal([]);
    expect(r.transfer_transactions.every((t) => t.auto_paired === true)).to.equal(true);
  });
});
