const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

/** #1141: custom labels on transactions and forecasts, one canonical spelling per label. */
describe("LabelService (#1141)", function () {
  this.timeout(30000);

  let dbManager;
  let container;
  let labels;

  const addTransaction = async (description, amount = -50, date = "2026-03-05") => {
    const [row] = await dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category) VALUES (?, ?, ?, 'Home') RETURNING id",
      [date, description, amount],
    );
    return row.id;
  };

  const addForecast = (notes = "Remodel") =>
    container.get("forecastService").createForecastItem({ category: "Home", amount: -500, frequency: "monthly", notes, target_month: "2026-01" });

  const match = (forecastId, transactionId, type = "manual") =>
    container.get("reconciliationRepository").createMatch(forecastId, transactionId, type, undefined, undefined, "2026-03");

  const labelCount = async () => (await dbManager.allAsync("SELECT COUNT(*) AS n FROM labels"))[0].n;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("label-service"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    labels = container.get("labelService");
  });

  afterEach(async () => {
    await dbManager.close();
  });

  describe("transaction labels", () => {
    it("round-trips any number of labels, sorted by name", async () => {
      const id = await addTransaction("Home Depot");
      await labels.setTransactionLabels(id, ["remodel-2027", "rental-oak-st"]);
      const got = await labels.getTransactionLabels(id);
      expect(got.labels).to.deep.equal(["remodel-2027", "rental-oak-st"]);
      expect(got.inherited).to.equal(false);
    });

    it("trims and keeps one spelling for names that differ only in case or spaces", async () => {
      const first = await addTransaction("Home Depot");
      const second = await addTransaction("Lowe's");
      await labels.setTransactionLabels(first, ["  Rental  Oak "]);
      await labels.setTransactionLabels(second, ["rental oak", "RENTAL OAK"]);
      expect((await labels.getTransactionLabels(second)).labels).to.deep.equal(["Rental Oak"]);
      expect(await labelCount()).to.equal(1);
    });

    it("removes a label from one transaction and keeps it on the others", async () => {
      const first = await addTransaction("Home Depot");
      const second = await addTransaction("Lowe's");
      await labels.setTransactionLabels(first, ["remodel", "shared-apt"]);
      await labels.setTransactionLabels(second, ["remodel"]);
      await labels.setTransactionLabels(first, ["shared-apt"]);
      expect((await labels.getTransactionLabels(first)).labels).to.deep.equal(["shared-apt"]);
      expect((await labels.getTransactionLabels(second)).labels).to.deep.equal(["remodel"]);
    });

    it("refuses an empty or overlong name", async () => {
      const id = await addTransaction("Home Depot");
      for (const bad of [["   "], ["x".repeat(41)], [42]]) {
        let error;
        try {
          await labels.setTransactionLabels(id, bad);
        } catch (err) {
          error = err;
        }
        expect(error, JSON.stringify(bad)).to.have.property("statusCode", 400);
      }
      expect(await labelCount()).to.equal(0);
    });

    it("says not found for a transaction that does not exist", async () => {
      let error;
      try {
        await labels.setTransactionLabels(999999, ["remodel"]);
      } catch (err) {
        error = err;
      }
      expect(error).to.have.property("statusCode", 404);
    });

    it("drops a transaction's labels with the transaction", async () => {
      const id = await addTransaction("Home Depot");
      await labels.setTransactionLabels(id, ["remodel"]);
      await container.get("transactionService").deleteTransaction(id);
      const rows = await dbManager.allAsync("SELECT * FROM transaction_labels WHERE transaction_id = ?", [id]);
      expect(rows).to.deep.equal([]);
    });
  });

  describe("forecast labels and the match", () => {
    it("round-trips a forecast's labels", async () => {
      const item = await addForecast();
      await labels.setForecastLabels(item.id, ["remodel-2027"]);
      expect(await labels.getForecastLabels(item.id)).to.deep.equal(["remodel-2027"]);
    });

    it("a matched transaction carries the forecast's labels", async () => {
      const item = await addForecast();
      const id = await addTransaction("Home Depot");
      await labels.setForecastLabels(item.id, ["remodel-2027"]);
      await match(item.id, id);
      const got = await labels.getTransactionLabels(id);
      expect(got.labels).to.deep.equal(["remodel-2027"]);
      expect(got.inherited).to.equal(true);
      expect(got.planLabels).to.deep.equal(["remodel-2027"]);
    });

    it("a suggested match carries nothing until it is confirmed", async () => {
      const item = await addForecast();
      const id = await addTransaction("Home Depot");
      await labels.setForecastLabels(item.id, ["remodel-2027"]);
      await match(item.id, id, "suggested");
      expect((await labels.getTransactionLabels(id)).labels).to.deep.equal([]);
    });

    it("a transaction's own labels win over the forecast's, even none", async () => {
      const item = await addForecast();
      const id = await addTransaction("Home Depot");
      await labels.setForecastLabels(item.id, ["remodel-2027"]);
      await match(item.id, id);
      await labels.setTransactionLabels(id, ["shared-apt"]);
      expect((await labels.getTransactionLabels(id)).labels).to.deep.equal(["shared-apt"]);
      await labels.setTransactionLabels(id, []);
      const none = await labels.getTransactionLabels(id);
      expect(none.labels).to.deep.equal([]);
      expect(none.inherited).to.equal(false);
    });

    it("clearing a transaction's own labels goes back to the forecast's", async () => {
      const item = await addForecast();
      const id = await addTransaction("Home Depot");
      await labels.setForecastLabels(item.id, ["remodel-2027"]);
      await match(item.id, id);
      await labels.setTransactionLabels(id, []);
      await labels.setTransactionLabels(id, null);
      expect((await labels.getTransactionLabels(id)).labels).to.deep.equal(["remodel-2027"]);
    });

    it("labels a page of transactions in one call", async () => {
      const item = await addForecast();
      const own = await addTransaction("Home Depot");
      const matched = await addTransaction("Lowe's");
      const bare = await addTransaction("Coffee");
      await labels.setForecastLabels(item.id, ["remodel-2027"]);
      await match(item.id, matched);
      await labels.setTransactionLabels(own, ["shared-apt"]);
      const byId = await labels.labelsForTransactions([own, matched, bare]);
      expect(byId.get(own)).to.include({ inherited: false });
      expect(byId.get(own).labels).to.deep.equal(["shared-apt"]);
      expect(byId.get(matched)).to.include({ inherited: true });
      expect(byId.get(matched).labels).to.deep.equal(["remodel-2027"]);
      expect(byId.get(bare).labels).to.deep.equal([]);
    });

    it("a removed forecast's Undo puts its labels back", async () => {
      const item = await addForecast();
      await labels.setForecastLabels(item.id, ["remodel-2027"]);
      const removed = container.get("removedForecastRepository");
      await removed.removeKeepingSnapshot(item.id);
      expect(await labels.getForecastLabels(item.id)).to.deep.equal([]);
      await removed.restore(item.id, async () => {});
      expect(await labels.getForecastLabels(item.id)).to.deep.equal(["remodel-2027"]);
    });
  });

  describe("managing labels", () => {
    it("lists labels with how many transactions and forecasts use them", async () => {
      const item = await addForecast();
      const id = await addTransaction("Home Depot");
      await labels.setForecastLabels(item.id, ["remodel"]);
      await labels.setTransactionLabels(id, ["remodel", "shared-apt"]);
      const list = await labels.listLabels();
      expect(list.map(({ name, transactionCount, forecastCount }) => ({ name, transactionCount, forecastCount }))).to.deep.equal([
        { name: "remodel", transactionCount: 1, forecastCount: 1 },
        { name: "shared-apt", transactionCount: 1, forecastCount: 0 },
      ]);
    });

    it("renames a label everywhere it is used", async () => {
      const item = await addForecast();
      const id = await addTransaction("Home Depot");
      await labels.setForecastLabels(item.id, ["remodel"]);
      await labels.setTransactionLabels(id, ["remodel"]);
      const [label] = await labels.listLabels();
      await labels.renameLabel(label.id, " Remodel 2027 ");
      expect((await labels.getTransactionLabels(id)).labels).to.deep.equal(["Remodel 2027"]);
      expect(await labels.getForecastLabels(item.id)).to.deep.equal(["Remodel 2027"]);
    });

    it("renames to a new case of the same name", async () => {
      const id = await addTransaction("Home Depot");
      await labels.setTransactionLabels(id, ["remodel"]);
      const [label] = await labels.listLabels();
      await labels.renameLabel(label.id, "Remodel");
      expect((await labels.getTransactionLabels(id)).labels).to.deep.equal(["Remodel"]);
    });

    it("refuses a rename onto another label's name", async () => {
      const id = await addTransaction("Home Depot");
      await labels.setTransactionLabels(id, ["remodel", "rental"]);
      const remodel = (await labels.listLabels()).find((l) => l.name === "remodel");
      let error;
      try {
        await labels.renameLabel(remodel.id, "RENTAL");
      } catch (err) {
        error = err;
      }
      expect(error).to.have.property("statusCode", 409);
    });

    it("deletes an unused label", async () => {
      const id = await addTransaction("Home Depot");
      await labels.setTransactionLabels(id, ["remodel"]);
      await labels.setTransactionLabels(id, []);
      const [label] = await labels.listLabels();
      await labels.deleteLabel(label.id);
      expect(await labels.listLabels()).to.deep.equal([]);
    });

    it("deleting a used label takes it off every item, leaving no link behind", async () => {
      const item = await addForecast();
      const id = await addTransaction("Home Depot");
      await labels.setForecastLabels(item.id, ["remodel", "rental"]);
      await labels.setTransactionLabels(id, ["remodel"]);
      const remodel = (await labels.listLabels()).find((l) => l.name === "remodel");
      await labels.deleteLabel(remodel.id);
      expect(await labels.getForecastLabels(item.id)).to.deep.equal(["rental"]);
      expect((await labels.getTransactionLabels(id)).labels).to.deep.equal([]);
      const links = await dbManager.allAsync(
        "SELECT label_id FROM transaction_labels UNION ALL SELECT label_id FROM forecast_labels WHERE label_id NOT IN (SELECT id FROM labels)",
      );
      expect(links).to.deep.equal([]);
    });

    it("says not found when renaming or deleting a label that does not exist", async () => {
      for (const act of [() => labels.renameLabel(999, "x"), () => labels.deleteLabel(999)]) {
        let error;
        try {
          await act();
        } catch (err) {
          error = err;
        }
        expect(error).to.have.property("statusCode", 404);
      }
    });
  });

  describe("filtering transactions by label", () => {
    it("lists only the transactions carrying the label, own or from their plan", async () => {
      const item = await addForecast();
      const own = await addTransaction("Home Depot");
      const matched = await addTransaction("Lowe's");
      const overridden = await addTransaction("Ace Hardware");
      await addTransaction("Coffee");
      await labels.setForecastLabels(item.id, ["remodel-2027"]);
      await match(item.id, matched);
      await match(item.id, overridden);
      await labels.setTransactionLabels(own, ["Remodel-2027"]);
      await labels.setTransactionLabels(overridden, []);
      const result = await container.get("transactionService").getAllTransactions({ filters: { label: "REMODEL-2027" } });
      expect(result.transactions.map((t) => t.description).sort()).to.deep.equal(["Home Depot", "Lowe's"]);
      expect(result.total).to.equal(2);
    });

    it("an unknown label lists nothing", async () => {
      await addTransaction("Coffee");
      const result = await container.get("transactionService").getAllTransactions({ filters: { label: "nope" } });
      expect(result.transactions).to.deep.equal([]);
    });
  });
});
