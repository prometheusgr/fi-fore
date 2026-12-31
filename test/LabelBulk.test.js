const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

/** #2288: add or remove one label on many rows at once, own labels only. */
describe("LabelService bulk add and remove (#2288)", function () {
  this.timeout(30000);

  let dbManager;
  let container;
  let labels;

  const addTransaction = async (description) => {
    const [row] = await dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category) VALUES ('2026-03-05', ?, -50, 'Home') RETURNING id",
      [description],
    );
    return row.id;
  };

  const addForecast = (notes) =>
    container.get("forecastService").createForecastItem({ category: "Home", amount: -500, frequency: "monthly", notes, target_month: "2026-01" });

  const match = (forecastId, transactionId) =>
    container.get("reconciliationRepository").createMatch(forecastId, transactionId, "manual", undefined, undefined, "2026-03");

  const names = async (id) => (await labels.getTransactionLabels(id)).labels;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("label-bulk"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    labels = container.get("labelService");
  });

  afterEach(async () => {
    await dbManager.close();
  });

  describe("transactions", () => {
    it("adds a label to every row, creating it when unknown", async () => {
      const ids = [await addTransaction("Lumber"), await addTransaction("Paint")];
      const result = await labels.bulkAddLabel("transaction", ids, "Renovation");
      expect(result.changed).to.equal(2);
      for (const id of ids) expect(await names(id)).to.deep.equal(["Renovation"]);
      expect((await labels.listLabels()).map((l) => l.name)).to.deep.equal(["Renovation"]);
    });

    it("keeps a row's other own labels and reuses an existing label's spelling", async () => {
      const id = await addTransaction("Lumber");
      await labels.setTransactionLabels(id, ["Rental"]);
      await labels.bulkAddLabel("transaction", [id], "  renovation ");
      await labels.bulkAddLabel("transaction", [await addTransaction("Paint")], "RENOVATION");
      expect(await names(id)).to.deep.equal(["renovation", "Rental"]);
      expect((await labels.listLabels()).map((l) => l.name)).to.deep.equal(["renovation", "Rental"]);
    });

    it("counts only the rows that changed when some already carry the label", async () => {
      const [a, b] = [await addTransaction("Lumber"), await addTransaction("Paint")];
      await labels.setTransactionLabels(a, ["Renovation"]);
      const result = await labels.bulkAddLabel("transaction", [a, b], "Renovation");
      expect(result.changed).to.equal(1);
      expect(result.previous.map((p) => p.id)).to.deep.equal([b]);
    });

    it("removes the label from rows that carry it and leaves the others alone", async () => {
      const [a, b] = [await addTransaction("Lumber"), await addTransaction("Paint")];
      await labels.setTransactionLabels(a, ["Renovation", "Rental"]);
      const result = await labels.bulkRemoveLabel("transaction", [a, b], "renovation");
      expect(result.changed).to.equal(1);
      expect(await names(a)).to.deep.equal(["Rental"]);
      expect(await names(b)).to.deep.equal([]);
    });

    it("remove with an unknown label changes nothing and creates nothing", async () => {
      const id = await addTransaction("Lumber");
      const result = await labels.bulkRemoveLabel("transaction", [id], "Nope");
      expect(result.changed).to.equal(0);
      expect(await labels.listLabels()).to.deep.equal([]);
    });

    it("rejects an empty list, a bad id, a bad label and too many ids", async () => {
      const id = await addTransaction("Lumber");
      const reject = async (call) => {
        try {
          await call();
        } catch (error) {
          return error.statusCode ?? error.status;
        }
        return null;
      };
      expect(await reject(() => labels.bulkAddLabel("transaction", [], "X"))).to.equal(400);
      expect(await reject(() => labels.bulkAddLabel("transaction", [id, "1"], "X"))).to.equal(400);
      expect(await reject(() => labels.bulkAddLabel("transaction", [id], " "))).to.equal(400);
      expect(await reject(() => labels.bulkAddLabel("nope", [id], "X"))).to.equal(400);
      const many = Array.from({ length: 5001 }, (_, i) => i + 1);
      expect(await reject(() => labels.bulkAddLabel("transaction", many, "X"))).to.equal(400);
    });

    it("an unknown id rejects the whole batch and changes nothing", async () => {
      const id = await addTransaction("Lumber");
      try {
        await labels.bulkAddLabel("transaction", [id, 999999], "Renovation");
        expect.fail("should have thrown");
      } catch (error) {
        expect(error.statusCode ?? error.status).to.equal(404);
      }
      expect(await names(id)).to.deep.equal([]);
      expect(await labels.listLabels()).to.deep.equal([]);
    });

    it("a row id from another household's database is unknown here", async () => {
      const other = DatabaseManager.getTestInstance(getTestDatabasePath("label-bulk-other"));
      await other.waitUntilReady();
      try {
        await addTransaction("Mine");
        await other.runAsync("INSERT INTO transactions (date, description, amount, category) VALUES ('2026-03-05', 'x', -1, 'Home')");
        await other.runAsync("INSERT INTO transactions (date, description, amount, category) VALUES ('2026-03-05', 'y', -1, 'Home')");
        const otherRows = await other.allAsync("SELECT id FROM transactions ORDER BY id");
        const mine = await dbManager.allAsync("SELECT id FROM transactions");
        const foreign = otherRows.map((r) => r.id).find((id) => !mine.some((m) => m.id === id));
        try {
          await labels.bulkAddLabel("transaction", [foreign], "Renovation");
          expect.fail("should have thrown");
        } catch (error) {
          expect(error.statusCode ?? error.status).to.equal(404);
        }
        const touched = await other.allAsync("SELECT COUNT(*) AS n FROM transaction_labels");
        expect(touched[0].n).to.equal(0);
      } finally {
        await other.close();
      }
    });
  });

  describe("inherited labels", () => {
    let planId;
    let txId;

    beforeEach(async () => {
      const plan = await addForecast("Remodel");
      planId = plan.id;
      await labels.setForecastLabels(planId, ["Renovation", "Home"]);
      txId = await addTransaction("Lumber");
      await match(planId, txId);
    });

    it("add keeps the inherited labels showing and leaves the plan item's labels alone", async () => {
      await labels.bulkAddLabel("transaction", [txId], "Rental");
      const got = await labels.getTransactionLabels(txId);
      expect(got.labels).to.deep.equal(["Home", "Rental", "Renovation"].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
      expect(got.planLabels).to.deep.equal(["Home", "Renovation"]);
      expect(await labels.getForecastLabels(planId)).to.deep.equal(["Home", "Renovation"]);
    });

    it("add of a label the row already inherits is a no-op that sets no own set", async () => {
      const result = await labels.bulkAddLabel("transaction", [txId], "Renovation");
      expect(result.changed).to.equal(0);
      const got = await labels.getTransactionLabels(txId);
      expect(got).to.include({ inherited: true, ownSet: false });
    });

    it("remove never removes an inherited label", async () => {
      const result = await labels.bulkRemoveLabel("transaction", [txId], "Renovation");
      expect(result.changed).to.equal(0);
      const got = await labels.getTransactionLabels(txId);
      expect(got.labels).to.deep.equal(["Home", "Renovation"]);
      expect(await labels.getForecastLabels(planId)).to.deep.equal(["Home", "Renovation"]);
    });

    it("remove on a row with its own set drops only the own label; the plan item keeps its labels", async () => {
      await labels.bulkAddLabel("transaction", [txId], "Rental");
      await labels.bulkRemoveLabel("transaction", [txId], "Rental");
      const got = await labels.getTransactionLabels(txId);
      expect(got.labels).to.deep.equal(["Home", "Renovation"]);
      expect(await labels.getForecastLabels(planId)).to.deep.equal(["Home", "Renovation"]);
    });
  });

  describe("plan items", () => {
    it("adds and removes a label on many plan items", async () => {
      const a = await addForecast("A");
      const b = await addForecast("B");
      await labels.setForecastLabels(b.id, ["Rental"]);
      const added = await labels.bulkAddLabel("forecast", [a.id, b.id], "Renovation");
      expect(added.changed).to.equal(2);
      expect(await labels.getForecastLabels(b.id)).to.deep.equal(["Renovation", "Rental"]);
      const removed = await labels.bulkRemoveLabel("forecast", [a.id, b.id], "Renovation");
      expect(removed.changed).to.equal(2);
      expect(await labels.getForecastLabels(a.id)).to.deep.equal([]);
      expect(await labels.getForecastLabels(b.id)).to.deep.equal(["Rental"]);
    });

    it("an unknown plan item rejects the batch", async () => {
      const a = await addForecast("A");
      try {
        await labels.bulkAddLabel("forecast", [a.id, 999999], "Renovation");
        expect.fail("should have thrown");
      } catch (error) {
        expect(error.statusCode ?? error.status).to.equal(404);
      }
      expect(await labels.getForecastLabels(a.id)).to.deep.equal([]);
    });
  });

  describe("restore", () => {
    it("puts transactions' previous own labels back, including having no own set", async () => {
      const plan = await addForecast("Remodel");
      await labels.setForecastLabels(plan.id, ["Home"]);
      const inheriting = await addTransaction("Lumber");
      await match(plan.id, inheriting);
      const own = await addTransaction("Paint");
      await labels.setTransactionLabels(own, ["Rental"]);
      const plain = await addTransaction("Nails");
      const result = await labels.bulkAddLabel("transaction", [inheriting, own, plain], "Renovation");
      await labels.restoreLabels("transaction", result.previous);
      expect(await labels.getTransactionLabels(inheriting)).to.include({ ownSet: false, inherited: true });
      expect((await labels.getTransactionLabels(inheriting)).labels).to.deep.equal(["Home"]);
      expect(await names(own)).to.deep.equal(["Rental"]);
      expect((await labels.getTransactionLabels(plain)).ownSet).to.equal(false);
    });

    it("restores a removal and plan items' labels", async () => {
      const id = await addTransaction("Lumber");
      await labels.setTransactionLabels(id, ["Renovation", "Rental"]);
      const removed = await labels.bulkRemoveLabel("transaction", [id], "Renovation");
      await labels.restoreLabels("transaction", removed.previous);
      expect(await names(id)).to.deep.equal(["Renovation", "Rental"]);
      const item = await addForecast("A");
      await labels.setForecastLabels(item.id, ["Rental"]);
      const added = await labels.bulkAddLabel("forecast", [item.id], "Renovation");
      await labels.restoreLabels("forecast", added.previous);
      expect(await labels.getForecastLabels(item.id)).to.deep.equal(["Rental"]);
    });

    it("rejects a restore naming an unknown row and changes nothing", async () => {
      const id = await addTransaction("Lumber");
      try {
        await labels.restoreLabels("transaction", [
          { id, labels: ["X"] },
          { id: 999999, labels: null },
        ]);
        expect.fail("should have thrown");
      } catch (error) {
        expect(error.statusCode ?? error.status).to.equal(404);
      }
      expect(await names(id)).to.deep.equal([]);
    });
  });
});
