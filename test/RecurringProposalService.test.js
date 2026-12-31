const { expect } = require("chai");
const sinon = require("sinon");
const { RecurringProposalRepository } = require("../dist/repositories/RecurringProposalRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #507: proposals from stored history, skipping what the plan covers; Accept, Undo and Dismiss.

const NOV = "2026-11";

describe("RecurringProposalService (#507)", () => {
  let db;
  let services;
  let service;

  const insertRow = (date, description, amount, category, account = 1) =>
    db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, ?, ?, ?)", [date, account, description, amount, category]);

  async function seedNetflixAndPower() {
    for (const month of ["2026-07", "2026-08", "2026-09", "2026-10"]) {
      await insertRow(`${month}-09`, "NETFLIX.COM 4521", -15.99, "Utilities");
      await insertRow(`${month}-12`, "City Power", -160, "Utilities");
    }
  }

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("recurring-proposal-service"));
    await db.waitUntilReady();
    services = ServiceContainer.forDatabase(db);
    service = services.get("recurringProposalService");
  });

  beforeEach(async () => {
    for (const table of ["reconciliation_matches", "transactions", "forecasts", "recurring_proposal_dismissals", "accounts"]) {
      await db.runAsync(`DELETE FROM ${table}`);
    }
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Card', 'credit')");
  });

  after(async () => {
    await db.close();
  });

  it("proposes the recurring charges in the stored history", async () => {
    await seedNetflixAndPower();
    const proposals = await service.proposals(NOV);
    expect(proposals.map((p) => p.label)).to.deep.equal(["City Power", "NETFLIX.COM"]);
    expect(proposals[1].evidence).to.have.length(4);
  });

  it("leaves out transfer legs", async () => {
    await db.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (1, 1, 2)");
    for (const month of ["2026-08", "2026-09", "2026-10"]) {
      await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category, transfer_id) VALUES (?, 1, 'Monthly sweep', -300, 'Utilities', 1)", [`${month}-02`]);
    }
    expect(await service.proposals(NOV)).to.deep.equal([]);
  });

  it("skips a charge an existing plan item already covers", async () => {
    await seedNetflixAndPower();
    await services.get("forecastService").createForecastItem({ category: "Utilities", amount: -160, frequency: "monthly", notes: "City Power" });
    expect((await service.proposals(NOV)).map((p) => p.label)).to.deep.equal(["NETFLIX.COM"]);
  });

  it("skips a charge in a category a category budget covers, its parent's included", async () => {
    await seedNetflixAndPower();
    await services.get("forecastService").createForecastItem({ category: "Home", amount: -2000, frequency: "monthly", forecast_type: "category", target_month: "2026-07" });
    expect(await service.proposals(NOV)).to.deep.equal([]);
  });

  it("accepts the chosen proposals at once, and they stop being proposed", async () => {
    await seedNetflixAndPower();
    const [power] = await service.proposals(NOV);
    const { createdIds } = await service.accept([power.key, "1|out|nothing like it"], NOV);

    expect(createdIds).to.have.length(1);
    const [item] = await db.allAsync("SELECT category, amount, frequency, notes, target_month, account_type FROM forecasts");
    expect(item).to.deep.equal({ category: "Utilities", amount: -160, frequency: "monthly", notes: "City Power", target_month: NOV, account_type: "cash" });
    expect((await service.proposals(NOV)).map((p) => p.label)).to.deep.equal(["NETFLIX.COM"]);
  });

  it("adds nothing a second time when Accept is sent twice", async () => {
    await seedNetflixAndPower();
    const keys = (await service.proposals(NOV)).map((p) => p.key);
    await service.accept(keys, NOV);
    const second = await service.accept(keys, NOV);
    expect(second.createdIds).to.deep.equal([]);
    expect(await db.allAsync("SELECT id FROM forecasts")).to.have.length(2);
  });

  it("undoes an accept by removing exactly the items it added", async () => {
    await seedNetflixAndPower();
    const keys = (await service.proposals(NOV)).map((p) => p.key);
    const { createdIds } = await service.accept(keys, NOV);
    expect(await service.undo(createdIds)).to.equal(2);
    expect(await service.proposals(NOV)).to.have.length(2);
  });

  it("remembers a dismissal, and restores it", async () => {
    await seedNetflixAndPower();
    const [power] = await service.proposals(NOV);
    await service.dismiss(power.key);
    await service.dismiss(power.key);
    expect((await service.proposals(NOV)).map((p) => p.label)).to.deep.equal(["NETFLIX.COM"]);

    await service.restore(power.key);
    expect(await service.proposals(NOV)).to.have.length(2);
  });

  describe("unplanned recurring reading (#1469)", () => {
    it("reads the recurring charges no plan item covers", async () => {
      await seedNetflixAndPower();
      const reading = await service.unplannedReading(NOV);
      expect(reading).to.include({ count: 2 });
      expect(reading.monthly).to.be.closeTo(175.99, 0.001);
      expect(reading.parts.map((p) => [p.category, p.count])).to.deep.equal([["Utilities", 2]]);
    });

    it("never counts a charge already matched to a plan item", async () => {
      await seedNetflixAndPower();
      const item = await services.get("forecastService").createForecastItem({ category: "Gifts", amount: -999, frequency: "yearly", notes: "Something else", target_month: "2026-12" });
      const [power] = await db.allAsync("SELECT id FROM transactions WHERE description = 'City Power' ORDER BY date DESC LIMIT 1");
      await db.runAsync("INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, 'manual')", [item.id, power.id]);
      const reading = await service.unplannedReading(NOV);
      expect(reading.count).to.equal(1);
      expect(reading.monthly).to.be.closeTo(15.99, 0.001);
    });

    it("is null when every recurring charge is in the plan", async () => {
      await seedNetflixAndPower();
      const forecasts = services.get("forecastService");
      await forecasts.createForecastItem({ category: "Utilities", amount: -160, frequency: "monthly", notes: "City Power" });
      await forecasts.createForecastItem({ category: "Utilities", amount: -15.99, frequency: "monthly", notes: "NETFLIX.COM" });
      expect(await service.unplannedReading(NOV)).to.equal(null);
    });

    it("gives the transaction ids behind a category's unplanned charges", async () => {
      await seedNetflixAndPower();
      await insertRow("2026-10-20", "One-off", -40, "Utilities");
      const ids = await service.unplannedChargeIds(["Utilities"], NOV);
      const rows = await db.allAsync(`SELECT description FROM transactions WHERE id IN (${ids.join(",")})`);
      expect(rows).to.have.length(8);
      expect(rows.map((r) => r.description)).to.not.include("One-off");
    });
  });

  it("keeps a dismissal after the price changes", async () => {
    await seedNetflixAndPower();
    const netflix = (await service.proposals(NOV)).find((p) => p.label === "NETFLIX.COM");
    await service.dismiss(netflix.key);
    await insertRow("2026-11-09", "NETFLIX.COM 7781", -17.99, "Utilities");
    expect((await service.proposals(NOV)).map((p) => p.label)).to.deep.equal(["City Power"]);
  });

  describe("kept between requests (#2306)", () => {
    // Server mode builds a container per request; the reading has to survive that.
    const nextRequest = () => ServiceContainer.forDatabase(db).get("recurringProposalService");
    const countHistoryReads = () => {
      const spy = sinon.spy(RecurringProposalRepository.prototype, "history");
      return spy;
    };
    afterEach(() => sinon.restore());

    it("reads the history once for repeated reads of an unchanged household", async () => {
      await seedNetflixAndPower();
      const spy = countHistoryReads();
      const first = await nextRequest().proposals(NOV);
      const second = await nextRequest().proposals(NOV);
      expect(second).to.deep.equal(first);
      expect(spy.callCount).to.equal(1);
    });

    it("reads again after a write, so a dismissal shows at once", async () => {
      await seedNetflixAndPower();
      const spy = countHistoryReads();
      const netflix = (await nextRequest().proposals(NOV)).find((p) => p.label === "NETFLIX.COM");
      await nextRequest().dismiss(netflix.key);
      expect((await nextRequest().proposals(NOV)).map((p) => p.label)).to.deep.equal(["City Power"]);
      expect(spy.callCount).to.equal(2);
    });

    it("keeps a month apart from another", async () => {
      await seedNetflixAndPower();
      const spy = countHistoryReads();
      await nextRequest().proposals(NOV);
      await nextRequest().proposals("2026-12");
      expect(spy.callCount).to.equal(2);
    });

    it("never hands one household's proposals to another", async () => {
      await seedNetflixAndPower();
      const other = DatabaseManager.getTestInstance(getTestDatabasePath("recurring-proposal-other"));
      await other.waitUntilReady();
      try {
        expect(await nextRequest().proposals(NOV)).to.have.length(2);
        expect(await ServiceContainer.forDatabase(other).get("recurringProposalService").proposals(NOV)).to.deep.equal([]);
      } finally {
        await other.close();
      }
    });
  });
});
