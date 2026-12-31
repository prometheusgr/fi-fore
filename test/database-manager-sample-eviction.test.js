// #1571: sample household connections follow the household cap, and Back to my data releases them.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { SampleHouseholdSwitch } = require("../dist/services/SampleHouseholdSwitch");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DatabaseManager sample household connections (#1571)", function () {
  this.timeout(20000);
  const reals = [];

  function realDatabase(label) {
    const real = DatabaseManager.getTestInstance(getTestDatabasePath(`sample-evict-${label}`));
    reals.push(real);
    return real;
  }

  async function openSample(real) {
    const sample = DatabaseManager.getSampleInstanceFor(real);
    await sample.waitUntilReady();
    return sample;
  }

  afterEach(async function () {
    DatabaseManager.setHouseholdInstanceCap(DatabaseManager.DEFAULT_HOUSEHOLD_INSTANCE_CAP);
    while (reals.length) {
      const real = reals.pop();
      await DatabaseManager.discardSampleInstanceFor(real);
      await real.close();
    }
  });

  it("keeps no more sample connections open than the household cap, least recently used first", async function () {
    DatabaseManager.setHouseholdInstanceCap(2);
    const [a, b, c] = ["a", "b", "c"].map(realDatabase);
    const sampleA = await openSample(a);
    const sampleB = await openSample(b);
    DatabaseManager.getSampleInstanceFor(a);

    const sampleC = await openSample(c);
    await DatabaseManager.settlePendingEvictions();

    const open = DatabaseManager.getOpenSamplePaths();
    expect(open).to.have.members([sampleA.getDatabasePath(), sampleC.getDatabasePath()]);
    expect(open).to.not.include(sampleB.getDatabasePath());
  });

  it("an evicted sample reopens with its rows on the next request", async function () {
    DatabaseManager.setHouseholdInstanceCap(1);
    const a = realDatabase("reopen-a");
    const sampleA = await openSample(a);
    await sampleA.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["Sample Checking", "cash"]);

    await openSample(realDatabase("reopen-b"));
    await DatabaseManager.settlePendingEvictions();

    const reopened = await openSample(a);
    const rows = await reopened.allAsync("SELECT name FROM accounts WHERE name = ?", ["Sample Checking"]);
    expect(rows).to.have.lengthOf(1);
  });

  it("Back to my data closes the sample connection and keeps its file", async function () {
    const real = realDatabase("close");
    const sample = await openSample(real);
    const samples = new SampleHouseholdSwitch();

    await samples.closeSample(real, "close-household");

    expect(DatabaseManager.getOpenSamplePaths()).to.not.include(sample.getDatabasePath());
    expect(fs.existsSync(sample.getDatabasePath())).to.equal(true);
  });

  it("never closes a sample with an operation in flight", async function () {
    const real = realDatabase("busy");
    const sample = await openSample(real);

    let insideError = null;
    await sample
      .executeTransaction(async () => {
        await DatabaseManager.releaseSampleInstanceFor(real);
        await sample.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["InsideTx", "cash"]);
      })
      .catch((err) => {
        insideError = err;
      });

    expect(insideError, insideError && insideError.message).to.equal(null);
    const rows = await (await openSample(real)).allAsync("SELECT name FROM accounts WHERE name = ?", ["InsideTx"]);
    expect(rows).to.have.lengthOf(1);
  });
});
