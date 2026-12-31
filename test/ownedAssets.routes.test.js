// Owned things (#2501): add, edit in place, remove and restore through /api/owned-assets; a deleted loan leaves the thing with no loan.

const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");
const sinon = require("sinon");

const routePath = path.resolve(__dirname, "../dist/routes/ownedAssets.js");
const accountsRoutePath = path.resolve(__dirname, "../dist/routes/accounts.js");

describe("Owned things routes (#2501)", function () {
  this.timeout(30000);
  let app;
  let dbManager;
  let container;
  let loanId;
  let cardId;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("owned-assets-route"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    app = express();
    app.use(express.json());
    delete require.cache[routePath];
    delete require.cache[accountsRoutePath];
    app.use("/api", require(routePath).default);
    app.use("/api", require(accountsRoutePath).default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
    const loan = await request(app).post("/api/accounts").send({ name: "Home loan", account_type: "loan", annual_rate: "5.25" });
    loanId = loan.body.data.accountId;
    cardId = (await request(app).post("/api/accounts").send({ name: "Visa", account_type: "credit" })).body.data.accountId;
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  const all = () => container.get("ownedAssetService").list();
  const home = () => ({ kind: "home", name: "Home", value: "410000", value_month: "2026-11", loan_account_id: String(loanId) });

  it("adds a home paid for by a loan, and a car with no loan", async function () {
    const added = await request(app).post("/api/owned-assets").send(home());
    expect(added.status).to.equal(201);
    const car = await request(app).post("/api/owned-assets").send({ kind: "car", name: "2019 hatchback", value: "9500", value_month: "2026-10", loan_account_id: "" });
    expect(car.status).to.equal(201);

    const things = await all();
    expect(things.map((t) => [t.kind, t.name, t.value, t.value_month, t.loan_account_id])).to.deep.equal([
      ["home", "Home", 410000, "2026-11", loanId],
      ["car", "2019 hatchback", 9500, "2026-10", null],
    ]);
  });

  it("edits a thing's value, its month and what paid for it", async function () {
    const [first] = await all();
    const res = await request(app).put(`/api/owned-assets/${first.id}`).send({ ...home(), value: "415000", value_month: "2026-12", loan_account_id: "" });
    expect(res.status).to.equal(200);
    const [edited] = await all();
    expect(edited).to.deep.include({ value: 415000, value_month: "2026-12", loan_account_id: null });
  });

  it("refuses a missing name, a negative value, a bad month, another kind and an account that isn't a loan", async function () {
    const bad = [
      { ...home(), name: "  " },
      { ...home(), value: "-1" },
      { ...home(), value: "abc" },
      { ...home(), value_month: "2026-13" },
      { ...home(), kind: "boat" },
      { ...home(), loan_account_id: String(cardId) },
      { ...home(), name: "x".repeat(81) },
    ];
    for (const body of bad) {
      const res = await request(app).post("/api/owned-assets").send(body);
      expect(res.status, JSON.stringify(body)).to.equal(400);
    }
  });

  it("removes a thing, then puts it back as it was", async function () {
    const before = await all();
    const car = before.find((t) => t.kind === "car");
    expect((await request(app).delete(`/api/owned-assets/${car.id}`)).status).to.equal(200);
    expect((await all()).map((t) => t.name)).not.to.include("2019 hatchback");

    const { id: _id, ...fields } = car;
    expect((await request(app).post("/api/owned-assets").send(fields)).status).to.equal(201);
    expect((await all()).find((t) => t.name === "2019 hatchback")).to.deep.include({ value: 9500, value_month: "2026-10", loan_account_id: null });
  });

  it("refuses a closed loan for a new thing, and keeps the closed loan a thing already names", async function () {
    const old = (await request(app).post("/api/accounts").send({ name: "Old car loan", account_type: "loan" })).body.data.accountId;
    const linked = (await request(app).post("/api/owned-assets").send({ ...home(), name: "Old car", kind: "car", loan_account_id: String(old) })).body.data.id;
    await container.get("accountService").closeAccount(old, "2026-12-01", { acknowledgeBalance: true });

    expect((await request(app).post("/api/owned-assets").send({ ...home(), loan_account_id: String(old) })).status).to.equal(400);
    const kept = await request(app).put(`/api/owned-assets/${linked}`).send({ ...home(), name: "Old car", kind: "car", value: "1", loan_account_id: String(old) });
    expect(kept.status).to.equal(200);
    await request(app).delete(`/api/owned-assets/${linked}`);
  });

  it("answers 404 for a thing that isn't there", async function () {
    expect((await request(app).put("/api/owned-assets/9999").send(home())).status).to.equal(404);
    expect((await request(app).delete("/api/owned-assets/9999")).status).to.equal(404);
  });

  it("leaves the thing with No loan when its loan account is deleted", async function () {
    const [first] = await all();
    await request(app).put(`/api/owned-assets/${first.id}`).send(home());
    expect((await request(app).delete(`/api/accounts/${loanId}`)).status).to.equal(200);
    expect((await all()).find((t) => t.id === first.id)).to.deep.include({ name: "Home", loan_account_id: null });
  });

  describe("a thing's own rate (#2611)", () => {
    let id;
    before(async function () {
      id = (await request(app).post("/api/owned-assets").send({ kind: "car", name: "Rate car", value: "20000", value_month: "2026-12", loan_account_id: "" })).body.data.id;
    });
    const rateOf = async () => (await all()).find((t) => t.id === id).growth_rate;
    const put = (growth_rate) => request(app).put(`/api/owned-assets/${id}/growth-rate`).send({ growth_rate });

    it("starts blank, the kind's default", async function () {
      expect(await rateOf()).to.equal(null);
    });

    it("keeps a loss or a gain typed as text or a number, .5 too", async function () {
      expect((await put("-8")).status).to.equal(200);
      expect(await rateOf()).to.equal(-8);
      await put(".5");
      expect(await rateOf()).to.equal(0.5);
      await put(-12.5);
      expect(await rateOf()).to.equal(-12.5);
    });

    it("keeps the rate when the value is edited", async function () {
      await request(app).put(`/api/owned-assets/${id}`).send({ kind: "car", name: "Rate car", value: "18000", value_month: "2026-12", loan_account_id: "" });
      expect(await rateOf()).to.equal(-12.5);
    });

    it("hands blank back to the default", async function () {
      expect((await put("  ")).status).to.equal(200);
      expect(await rateOf()).to.equal(null);
    });

    it("refuses a rate outside -50 to 20 or one it can't read, and keeps the saved one", async function () {
      await put("4");
      for (const bad of ["-50.5", "20.1", "abc", "1e2", "5%", true, "-"]) {
        const res = await put(bad);
        expect(res.status, String(bad)).to.equal(400);
        expect(res.body.error.message).to.equal("The rate takes a number from -50 to 20% a year.");
      }
      expect(await rateOf()).to.equal(4);
    });

    it("answers 404 for a thing that isn't there", async function () {
      expect((await request(app).put("/api/owned-assets/9999/growth-rate").send({ growth_rate: "1" })).status).to.equal(404);
    });
  });

  describe("a new loan made with the thing (#2690)", () => {
    const withNewLoan = (extra = {}) => ({ kind: "home", name: "Lake house", value: "300000", value_month: "2026-11", loan_account_id: "new", new_loan_name: "Lake mortgage", new_loan_rate: "4.5", ...extra });
    const accounts = () => container.get("accountService").getAllAccountsWithStats();
    const loanNamed = async (name) => (await container.get("loanService").withTerms(await accounts())).find((a) => a.name === name);

    it("creates the loan account with its rate and links the thing to it", async function () {
      const res = await request(app).post("/api/owned-assets").send(withNewLoan());
      expect(res.status).to.equal(201);
      const loan = await loanNamed("Lake mortgage");
      expect(loan.loan).to.deep.include({ annual_rate: 4.5, payment_forecast_id: null });
      expect((await all()).find((t) => t.id === res.body.data.id).loan_account_id).to.equal(loan.id);
    });

    it("takes a blank rate, and switches an edited thing to a new loan", async function () {
      const thing = (await all()).find((t) => t.name === "Lake house");
      const res = await request(app).put(`/api/owned-assets/${thing.id}`).send(withNewLoan({ new_loan_name: "Second mortgage", new_loan_rate: "" }));
      expect(res.status).to.equal(200);
      const loan = await loanNamed("Second mortgage");
      expect(loan.loan.annual_rate).to.equal(null);
      expect((await all()).find((t) => t.id === thing.id).loan_account_id).to.equal(loan.id);
    });

    it("refuses a blank or taken loan name and a bad rate, and leaves no loan or thing behind", async function () {
      const before = { things: (await all()).length, accounts: (await accounts()).length };
      for (const extra of [{ new_loan_name: "  " }, { new_loan_name: "Lake mortgage" }, { new_loan_rate: "abc" }, { new_loan_rate: "150" }, { name: "" }]) {
        const res = await request(app).post("/api/owned-assets").send(withNewLoan(extra));
        expect(res.status, JSON.stringify(extra)).to.equal(400);
      }
      expect({ things: (await all()).length, accounts: (await accounts()).length }).to.deep.equal(before);
    });
  });

  describe("a home's address (#2693)", () => {
    const home = (extra = {}) => ({ kind: "home", name: "Address home", value: "300000", value_month: "2026-11", loan_account_id: "", address: "  12 Elm St #4 & Co, Austin TX  ", ...extra });
    const thingNamed = async (name) => (await all()).find((t) => t.name === name);

    it("stores a home's address trimmed, as typed", async function () {
      const res = await request(app).post("/api/owned-assets").send(home());
      expect(res.status).to.equal(201);
      expect((await thingNamed("Address home")).address).to.equal("12 Elm St #4 & Co, Austin TX");
    });

    it("keeps none for a blank address or for a car", async function () {
      await request(app).post("/api/owned-assets").send(home({ name: "Blank home", address: "  " }));
      await request(app).post("/api/owned-assets").send(home({ kind: "car", name: "Addressed car" }));
      expect((await thingNamed("Blank home")).address).to.equal(null);
      expect((await thingNamed("Addressed car")).address).to.equal(null);
    });

    it("refuses an address over 200 characters", async function () {
      const res = await request(app).post("/api/owned-assets").send(home({ name: "Long home", address: "x".repeat(201) }));
      expect(res.status).to.equal(400);
    });

    it("edits the address in place, and clears it with a blank", async function () {
      const thing = await thingNamed("Address home");
      const body = (address) => ({ kind: "home", name: "Address home", value: "300000", value_month: "2026-11", loan_account_id: "", address });
      expect((await request(app).put("/api/owned-assets/" + thing.id).send(body("9 Oak Ave"))).status).to.equal(200);
      expect((await thingNamed("Address home")).address).to.equal("9 Oak Ave");
      await request(app).put("/api/owned-assets/" + thing.id).send(body(""));
      expect((await thingNamed("Address home")).address).to.equal(null);
    });
  });

  describe("a car's year, make and model (#2694)", () => {
    const car = (extra = {}) => ({ kind: "car", name: "Vehicle car", value: "9000", value_month: "2026-11", loan_account_id: "", vehicle_year: " 2019 ", vehicle_make: "  Honda ", vehicle_model: " Civic  ", ...extra });
    const thingNamed = async (name) => (await all()).find((t) => t.name === name);

    it("stores a car's year, make and model trimmed", async function () {
      const res = await request(app).post("/api/owned-assets").send(car());
      expect(res.status).to.equal(201);
      const saved = await thingNamed("Vehicle car");
      expect([saved.vehicle_year, saved.vehicle_make, saved.vehicle_model]).to.deep.equal(["2019", "Honda", "Civic"]);
    });

    it("keeps none for blanks or for a home", async function () {
      await request(app).post("/api/owned-assets").send(car({ name: "Blank car", vehicle_year: "", vehicle_make: " ", vehicle_model: "" }));
      await request(app).post("/api/owned-assets").send(car({ kind: "home", name: "Vehicle home" }));
      const blank = await thingNamed("Blank car");
      expect([blank.vehicle_year, blank.vehicle_make, blank.vehicle_model]).to.deep.equal([null, null, null]);
      const home = await thingNamed("Vehicle home");
      expect([home.vehicle_year, home.vehicle_make, home.vehicle_model]).to.deep.equal([null, null, null]);
    });

    it("refuses a year that is not four digits in a sane range", async function () {
      for (const vehicle_year of ["19", "20199", "abc", "1899", "2200", "2019.5", "-2019"]) {
        const res = await request(app).post("/api/owned-assets").send(car({ name: "Bad year", vehicle_year }));
        expect(res.status, vehicle_year).to.equal(400);
      }
      expect(await thingNamed("Bad year")).to.equal(undefined);
    });

    it("takes a year sent as a number", async function () {
      expect((await request(app).post("/api/owned-assets").send(car({ name: "Numeric year", vehicle_year: 2019 }))).status).to.equal(201);
      expect((await thingNamed("Numeric year")).vehicle_year).to.equal("2019");
    });

    it("refuses a make or model over 60 characters", async function () {
      expect((await request(app).post("/api/owned-assets").send(car({ name: "Long make", vehicle_make: "x".repeat(61) }))).status).to.equal(400);
      expect((await request(app).post("/api/owned-assets").send(car({ name: "Long model", vehicle_model: "x".repeat(61) }))).status).to.equal(400);
    });

    it("edits the details in place, and clears them with blanks", async function () {
      const thing = await thingNamed("Vehicle car");
      const body = (vehicle_year, vehicle_make, vehicle_model) => ({ kind: "car", name: "Vehicle car", value: "9000", value_month: "2026-11", loan_account_id: "", vehicle_year, vehicle_make, vehicle_model });
      expect((await request(app).put("/api/owned-assets/" + thing.id).send(body("2021", "Toyota", "Camry"))).status).to.equal(200);
      expect((await thingNamed("Vehicle car")).vehicle_make).to.equal("Toyota");
      await request(app).put("/api/owned-assets/" + thing.id).send(body("", "", ""));
      const cleared = await thingNamed("Vehicle car");
      expect([cleared.vehicle_year, cleared.vehicle_make, cleared.vehicle_model]).to.deep.equal([null, null, null]);
    });
  });

  describe("a car's make and model given as numbers (#2741)", () => {
    const car = (extra = {}) => ({ kind: "car", name: "Numeric car", value: "9000", value_month: "2026-11", loan_account_id: "", ...extra });
    const thingNamed = async (name) => (await all()).find((t) => t.name === name);

    it("stores a make or model sent as a JSON number as its text", async function () {
      const res = await request(app).post("/api/owned-assets").send(car({ vehicle_make: 3, vehicle_model: 2019 }));
      expect(res.status).to.equal(201);
      const saved = await thingNamed("Numeric car");
      expect([saved.vehicle_make, saved.vehicle_model]).to.deep.equal(["3", "2019"]);
    });
  });

  describe("the year limit reads the household's year, not the server's (#2741)", () => {
    pinTimezone("UTC");
    const car = (extra = {}) => ({ kind: "car", name: "Year car", value: "9000", value_month: "2026-11", loan_account_id: "", ...extra });

    let clock;
    beforeEach(async function () {
      // 31 December 2026, 5pm in Los Angeles: already 1 January 2027 on a UTC server.
      clock = sinon.useFakeTimers({ now: new Date("2027-01-01T01:00:00Z"), toFake: ["Date"] });
      await container.get("householdClockService").setTimeZone("America/Los_Angeles");
    });
    afterEach(async function () {
      clock.restore();
      await container.get("householdClockService").setTimeZone("");
    });

    it("allows next year for the household, not the year after it", async function () {
      expect((await request(app).post("/api/owned-assets").send(car({ name: "Too new", vehicle_year: "2028" }))).status).to.equal(400);
      expect((await request(app).post("/api/owned-assets").send(car({ name: "Next year", vehicle_year: "2027" }))).status).to.equal(201);
    });
  });

  describe("a home's purchase month and its new loan's term (#2695)", () => {
    const newHome = (extra = {}) => ({ kind: "home", name: "Term home", value: "300000", value_month: "2026-11", loan_account_id: "new", new_loan_name: "Term mortgage", new_loan_rate: "4.5", purchase_month: "2018-06", ...extra });
    const accounts = () => container.get("accountService").getAllAccountsWithStats();
    const loanNamed = async (name) => (await container.get("loanService").withTerms(await accounts())).find((a) => a.name === name);
    const thingNamed = async (name) => (await all()).find((t) => t.name === name);

    it("stores the purchase month, and the new loan's originated month and a 30-year term when none is sent", async function () {
      const res = await request(app).post("/api/owned-assets").send(newHome());
      expect(res.status).to.equal(201);
      expect((await thingNamed("Term home")).purchase_month).to.equal("2018-06");
      expect((await loanNamed("Term mortgage")).loan).to.deep.include({ originated_month: "2018-06", term_years: 30 });
    });

    it("takes a chosen term from 15, 20, 25 or 30", async function () {
      const res = await request(app).post("/api/owned-assets").send(newHome({ name: "Short home", new_loan_name: "Short mortgage", loan_term_years: "15" }));
      expect(res.status).to.equal(201);
      expect((await loanNamed("Short mortgage")).loan.term_years).to.equal(15);
    });

    it("gives the new loan no term when no purchase month is set", async function () {
      const res = await request(app).post("/api/owned-assets").send(newHome({ name: "Undated home", new_loan_name: "Undated mortgage", purchase_month: "" }));
      expect(res.status).to.equal(201);
      expect((await thingNamed("Undated home")).purchase_month).to.equal(null);
      expect((await loanNamed("Undated mortgage")).loan).to.deep.include({ originated_month: null, term_years: null });
    });

    it("keeps no purchase month for a car", async function () {
      const res = await request(app).post("/api/owned-assets").send({ kind: "car", name: "Dated car", value: "9000", value_month: "2026-10", loan_account_id: "", purchase_month: "2020-01" });
      expect(res.status).to.equal(201);
      expect((await thingNamed("Dated car")).purchase_month).to.equal(null);
    });

    it("refuses a bad month or a term that isn't offered, leaving nothing behind", async function () {
      const before = { things: (await all()).length, accounts: (await accounts()).length };
      for (const extra of [{ purchase_month: "June 2018" }, { loan_term_years: "10" }, { loan_term_years: "abc" }]) {
        const res = await request(app).post("/api/owned-assets").send(newHome({ name: "Bad home", new_loan_name: "Bad mortgage", ...extra }));
        expect(res.status, JSON.stringify(extra)).to.equal(400);
      }
      expect({ things: (await all()).length, accounts: (await accounts()).length }).to.deep.equal(before);
    });

    it("edits the purchase month in place", async function () {
      const thing = await thingNamed("Term home");
      const res = await request(app).put(`/api/owned-assets/${thing.id}`).send({ kind: "home", name: "Term home", value: "300000", value_month: "2026-11", loan_account_id: String(thing.loan_account_id), purchase_month: "2019-02" });
      expect(res.status).to.equal(200);
      expect((await thingNamed("Term home")).purchase_month).to.equal("2019-02");
    });

    it("keeps a loan's term when its page saves the rate again", async function () {
      const loan = await loanNamed("Term mortgage");
      const res = await request(app).put(`/api/accounts/${loan.id}`).send({ name: "Term mortgage", account_type: "loan", annual_rate: "5" });
      expect(res.status).to.equal(200);
      expect((await loanNamed("Term mortgage")).loan).to.deep.include({ annual_rate: 5, originated_month: "2018-06", term_years: 30 });
    });
  });
});
