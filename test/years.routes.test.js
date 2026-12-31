const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Year routes (#2485)", function () {
  let app;
  let dbManager;
  let container;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("years-routes"));
    await dbManager.waitUntilReady();

    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);

    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use(require("../dist/routes/years").default);
    app.use(require("../dist/routes/days").default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  const thisYear = new Date().getFullYear();

  async function withPlan() {
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync(`INSERT INTO forecasts (category, amount, frequency, target_month) VALUES ('Salary', 3000, 'monthly', '${thisYear}-01'), ('Rent', -1200, 'monthly', '${thisYear}-01')`);
  }

  it("renders the Year empty state on an empty database", async function () {
    await dbManager.runAsync("DELETE FROM forecasts");

    const response = await request(app).get("/years");

    expect(response.status).to.equal(200);
    expect(response.text).to.include("Your year fills in once your plan has recurring items.");
    expect(response.text).to.include('data-testid="empty-state-action"');
  });

  it("renders the full page when every forecast is one-time but an account has a balance", async function () {
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Years Checking', 'cash')");
    const { id } = await dbManager.getAsync("SELECT id FROM accounts WHERE name = 'Years Checking'");
    await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2025-01-15', ?, 'Paycheck', 2500, 'Salary')", [id]);

    const response = await request(app).get("/years");

    expect(response.status).to.equal(200);
    expect(response.text).to.not.include('data-testid="empty-state-action"');
    expect(response.text).to.include('data-testid="net-worth-chart"');

    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts WHERE name = 'Years Checking'");
  });

  describe("one page, no lenses", function () {
    before(withPlan);

    it("shows the range chip, the chart, the split and a row per year, with no lens tabs or scenario toggles", async function () {
      const { status, text } = await request(app).get("/years");

      expect(status).to.equal(200);
      expect(text).to.include("<title>Outlook - fi-fore</title>");
      expect(text).to.include(`${thisYear} to ${thisYear + 10}`);
      expect(text).to.not.include('class="lens-tabs"');
      expect(text).to.not.include("toggle-scenario");
      expect(text.match(/data-testid="year-row"/g)).to.have.length(11);
    });

    for (const old of ["/years?lens=charges", "/years?lens=mix&year=2027", "/years?lens=cash&range=20&scenarios=1"]) {
      it(`redirects the old ${old} to the page`, async function () {
        const response = await request(app).get(old);
        expect(response.status).to.equal(302);
        expect(response.headers.location).to.equal(old.includes("year=2027") ? "/years?year=2027" : "/years");
      });
    }

    it("opens the year asked for", async function () {
      const { text } = await request(app).get(`/years?year=${thisYear + 2}`);
      expect(text).to.match(new RegExp(`data-year="${thisYear + 2}"[^]*?aria-expanded="true"`));
    });

    it("redirects Projection Settings to the page, whose chips edit the same settings", async function () {
      const response = await request(app).get("/api/settings/projection");
      expect(response.status).to.equal(302);
      expect(response.headers.location).to.equal("/years");
    });

    it("answers a year's months as a fragment", async function () {
      const { status, text } = await request(app).get(`/years/months?year=${thisYear + 1}`);
      expect(status).to.equal(200);
      expect(text).to.not.include("<title>");
      expect(text.match(/data-testid="year-month"/g)).to.have.length(12);
    });

    it("refuses months for a year it can't read", async function () {
      const response = await request(app).get("/years/months?year=abc").set("HX-Request", "true");
      expect(response.status).to.equal(400);
    });

    it("keeps the range picked and answers the page over it", async function () {
      const response = await request(app).put("/years/range").type("form").send({ range: "5" });
      expect(response.status).to.equal(200);
      expect(response.text).to.include(`${thisYear} to ${thisYear + 5}`);
      expect((await request(app).get("/years")).text).to.include(`${thisYear} to ${thisYear + 5}`);
      await request(app).put("/years/range").type("form").send({ range: "10" });
    });

    it("refuses a range it doesn't offer", async function () {
      const response = await request(app).put("/years/range").type("form").send({ range: "7" }).set("HX-Request", "true");
      expect(response.status).to.equal(400);
    });

    it("lists the ranges in the range chip's picker, the kept one marked", async function () {
      const response = await request(app).get("/days/month-picker?period=range");
      expect(response.status).to.equal(200);
      for (const range of [5, 10, 20]) expect(response.text).to.include(`data-testid="year-range-${range}"`);
      expect(response.text).to.match(/data-testid="year-range-10"[^>]*aria-current="true"/);
      expect(response.text).to.include('hx-put="/years/range"');
    });

    it("saves a car's default loss and refuses one past the bound (#2611)", async function () {
      const saved = await request(app).put("/years/assumption").type("form").send({ key: "car_value_rate", value: "-20" });
      expect(saved.status).to.equal(200);
      expect((await container.get("decadeProjectionService").getProjectionSettings()).car_value_rate).to.equal(-20);
      const refused = await request(app).put("/years/assumption").type("form").send({ key: "car_value_rate", value: "-60" }).set("HX-Request", "true");
      expect(refused.status).to.equal(400);
      await request(app).put("/years/assumption").type("form").send({ key: "car_value_rate", value: "-15" });
    });

    it("saves a chip's assumption and answers the page with focus back on the chip", async function () {
      const response = await request(app).put("/years/assumption").type("form").send({ key: "inflation_rate", value: "2.5" });
      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-focus="year-chip-inflation_rate"');
      expect(response.text).to.match(/Spending <b>\+2\.5% a year<\/b>/);
      await request(app).put("/years/assumption").type("form").send({ key: "inflation_rate", value: "3" });
    });

    it("refuses an assumption out of bounds with the standard error, not a 200 error div (#2124)", async function () {
      const response = await request(app).put("/years/assumption").type("form").send({ key: "inflation_rate", value: "99" }).set("HX-Request", "true");
      expect(response.status).to.equal(400);
      expect(response.text).to.include("alert-error");
      expect(response.text).to.not.include('class="error"');
    });

    it("lets a failure reach the error handler instead of answering 200 (#2124)", async function () {
      container.override("yearPageService", { getRange: async () => 10, getPage: async () => { throw new Error("boom"); } });
      const response = await request(app).get("/years").set("HX-Request", "true");
      container.clearAll();
      container.initialize(dbManager);
      expect(response.status).to.equal(500);
      expect(response.text).to.not.include("Error loading Years view");
    });
  });

  describe("cards and loans (#1892)", function () {
    it("states the card assumption and each loan", async function () {
      await dbManager.runAsync("DELETE FROM forecasts");
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Years Mortgage', 'credit')");
      const { id } = await dbManager.getAsync("SELECT id FROM accounts WHERE name = 'Years Mortgage'");
      await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2025-01-15', ?, 'Opening', -200000, 'Loans')", [id]);
      await dbManager.runAsync("INSERT INTO forecasts (category, notes, amount, frequency) VALUES ('Salary', NULL, 9000, 'monthly'), ('Home Mortgage', 'Mortgage payment', -1200, 'monthly')");
      await container.get("loanService").saveFor(id, { annual_rate: 6, payment_forecast_id: null });

      const response = await request(app).get("/years");

      expect(response.status).to.equal(200);
      expect(response.text).to.include("Cards: paid in full each month; balance held at");
      expect(response.text).to.match(/Years Mortgage: held at \$200,000 owed\. Add its planned payment on <a href="\/api\/accounts\/(\d+)#account-loan"[^>]*>its account page<\/a> to project it\./);
    });
  });
});
