const fs = require("fs");
const { expect } = require("chai");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");

/**
 * ServiceContainer.forDatabase(dbManager) builds a fresh, fully-wired container
 * against an injected DatabaseManager without touching the process singleton.
 * This is the seam per-request/per-household resolution is built on, so the
 * isolation guarantee below is the point of the whole method.
 */
describe("ServiceContainer.forDatabase", () => {
  let dbManagerA;
  let dbManagerB;
  let dbPathA;
  let dbPathB;

  before(async () => {
    dbPathA = getTestDatabasePath("container-for-database-a");
    dbPathB = getTestDatabasePath("container-for-database-b");
    dbManagerA = DatabaseManager.getTestInstance(dbPathA);
    await dbManagerA.waitUntilReady();
    dbManagerB = DatabaseManager.getTestInstance(dbPathB);
    await dbManagerB.waitUntilReady();
  });

  after(async () => {
    if (dbManagerA) await dbManagerA.close();
    if (dbManagerB) await dbManagerB.close();
    for (const p of [dbPathA, dbPathB]) {
      try {
        if (p && fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Windows may still hold the file; the cleanup script sweeps it later.
      }
    }
  });

  it("returns a container with the full service graph registered", () => {
    const container = ServiceContainer.forDatabase(dbManagerA);

    expect(container).to.be.instanceOf(ServiceContainer);
    expect(container.get("transactionService")).to.exist;
    expect(container.get("reconciliationService")).to.exist;
    expect(container.get("getMonthlyReconciliationUseCase")).to.exist;
    expect(container.getRegisteredServices().length).to.be.greaterThan(20);
  });

  it("wires SimpleFIN sync and a household secret store (#233)", async () => {
    const { SimpleFinSyncService } = require("../dist/services/SimpleFinSyncService");
    const { SecretStore, SecretStorageUnavailableError } = require("../dist/services/SecretStore");
    const container = ServiceContainer.forDatabase(dbManagerA);

    expect(container.get("simpleFinSyncService")).to.be.instanceOf(SimpleFinSyncService);
    const store = container.get("secretStore");
    expect(store).to.be.instanceOf(SecretStore);
    // Plain Node is desktop mode without Electron, so there is no safeStorage to write with.
    const err = await store.assertWritable().then(
      () => null,
      (e) => e,
    );
    expect(err).to.be.instanceOf(SecretStorageUnavailableError);
    expect(err.message).to.match(/secure storage/);
  });

  it("does not disturb or reuse the singleton container", () => {
    const singleton = ServiceContainer.getInstance();
    const container = ServiceContainer.forDatabase(dbManagerA);

    expect(container).to.not.equal(singleton);
    expect(ServiceContainer.getInstance()).to.equal(singleton);
  });

  it("gives each call its own service instances", () => {
    const first = ServiceContainer.forDatabase(dbManagerA);
    const second = ServiceContainer.forDatabase(dbManagerA);

    expect(first).to.not.equal(second);
    expect(first.get("transactionService")).to.not.equal(
      second.get("transactionService")
    );
  });

  it("requires a DatabaseManager rather than silently falling back to the singleton", () => {
    expect(() => ServiceContainer.forDatabase(undefined)).to.throw(
      /DatabaseManager/
    );
  });

  it("rejects a truthy value that is not a DatabaseManager", () => {
    // A bare household id or a forgotten `await` is the realistic slip here.
    // Failing at the wiring point beats a container that looks fully wired
    // and then dies inside the first repository someone pulls out of it.
    for (const notADbManager of ["household-a", {}, Promise.resolve(null), 42]) {
      expect(() => ServiceContainer.forDatabase(notADbManager)).to.throw(
        /DatabaseManager/
      );
    }
  });

  it("never shares data between containers built on different databases", async () => {
    const containerA = ServiceContainer.forDatabase(dbManagerA);
    const containerB = ServiceContainer.forDatabase(dbManagerB);

    const created = await containerA
      .get("accountService")
      .createAccount("Household A Checking", "cash");

    const accountsInA = await containerA.get("accountService").getAllAccounts();
    const accountsInB = await containerB.get("accountService").getAllAccounts();

    expect(created.success, created.message).to.equal(true);
    expect(accountsInA.map((a) => a.name)).to.include("Household A Checking");
    expect(accountsInB.map((a) => a.name)).to.not.include(
      "Household A Checking"
    );
  });
});
