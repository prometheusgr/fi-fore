const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Unmatched transactions carry their category path (#876)", function () {
  this.timeout(30000);
  let db, reconciliation;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("recon-category-path"));
    await db.waitUntilReady();
    reconciliation = ServiceContainer.forDatabase(db).get("reconciliationService");
    await db.runAsync("DELETE FROM categories");
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1,'Checking','cash') ON CONFLICT DO NOTHING");
    await db.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (1,'Food',NULL),(2,'Groceries',1),(3,'Rent',NULL)");
    await db.runAsync(`INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-05',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1),'Shop',-100,'Groceries'),
      ('2026-01-06',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1),'Landlord',-900,'Rent')`);
  });

  after(async () => {
    await db.close();
  });

  it("gives the parent path for a child and the name for a top-level category", async () => {
    const r = await reconciliation.getMonthlyReconciliation("2026-01", ["cash"]);
    const byName = Object.fromEntries(r.unmatched_transactions.map((t) => [t.category, t.category_path]));
    expect(byName).to.deep.equal({ Groceries: "Food > Groceries", Rent: "Rent" });
  });

  it("gives unmatched plan items their category path too (#1389)", async () => {
    await db.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, target_month, account_type) VALUES ('Groceries', -300, 'once', '2026-01', 'cash')",
    );
    const r = await reconciliation.getMonthlyReconciliation("2026-01", ["cash"]);
    const item = r.unmatched_forecasts.find((f) => f.category === "Groceries");
    expect(item.category_path).to.equal("Food > Groceries");
  });
});
