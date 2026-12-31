/**
 * #1168: the Home page and its lazily loaded cards.
 */
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { createHomeRouter } = require("../dist/routes/home");
const { errorHandler } = require("../dist/middleware/errorHandler");

describe("home routes (#1168)", function () {
  this.timeout(15000);

  let db;
  let container;

  function appWith(router) {
    const app = express();
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use(router);
    return app;
  }

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("home-routes"));
    await db.waitUntilReady();
    container = ServiceContainer.forDatabase(db);
  });

  after(async () => {
    if (db) await db.close();
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM reconciliation_matches");
    await db.runAsync("DELETE FROM transactions");
    await db.runAsync("DELETE FROM forecasts");
    await db.runAsync("DELETE FROM accounts WHERE id > 0");
    const prefs = container.get("userPreferenceService");
    await prefs.setPreference("onboarding_completed", "true");
    await prefs.setPreference("onboarding_guide_dismissed", "false");
  });

  async function seedAccounts() {
    await db.runAsync(`INSERT INTO accounts (id, name, account_type) VALUES (11, 'Checking', 'cash'), (13, 'Visa', 'credit')`);
    await db.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 1000, 'Income'),
      ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa')) ORDER BY name = 'Visa' DESC, id LIMIT 1), 'Dinner', -60, 'Food')
    `);
  }

  it("GET /home sends first-time users to first run", async () => {
    await container.get("userPreferenceService").setPreference("onboarding_completed", "false");

    const res = await request(appWith(createHomeRouter())).get("/home");

    expect(res.status).to.equal(302);
    expect(res.headers.location).to.equal("/first-run");
  });

  it("GET /home renders the cards for a household with accounts", async () => {
    await seedAccounts();

    const res = await request(appWith(createHomeRouter())).get("/home").expect(200);

    expect(res.text).to.include('data-testid="home-headline-slot"');
    expect(res.text).to.include('data-testid="home-ratio"');
    expect(res.text).to.not.include('data-testid="home-now"');
  });

  it("GET /home shows the getting-started panel, not the cards, with no accounts", async () => {
    const res = await request(appWith(createHomeRouter())).get("/home").expect(200);

    expect(res.text).to.include("getting-started-panel");
    expect(res.text).to.not.include('data-testid="home-headline-slot"');
  });

  it("GET /home points Add your plan at Needs review for the newest month with charges (#2300)", async () => {
    await seedAccounts();

    const res = await request(appWith(createHomeRouter())).get("/home").expect(200);

    expect(res.text).to.match(/<a href="\/days\?month=2026-01&amp;tab=review"\s+class="step-item step-2/);
  });

  it("GET /home gives a household left in the old guided mode the same checklist (#586)", async () => {
    await container.get("userPreferenceService").setPreference("progression_mode", "guided");

    const res = await request(appWith(createHomeRouter())).get("/home").expect(200);

    expect(res.text).to.include("getting-started-panel");
    expect(res.text).to.not.include("progression-panel");
    expect(res.text).to.not.match(/unlock/i);
  });

  it("GET /api/home/headline says how the household's month is going, over Days' Cash tiles (#2381)", async () => {
    await seedAccounts();
    const asked = [];
    const homeService = {
      getHeadline: async (month) => (asked.push(month), container.get("homeService").getHeadline(month)),
    };

    const res = await request(appWith(createHomeRouter({ homeService }))).get("/api/home/headline").expect(200);

    const current = new Date();
    const thisMonth = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}`;
    expect(asked).to.deep.equal([thisMonth]);
    expect(res.text).to.include('data-testid="home-headline-text"');
    expect(res.text.match(/data-testid="cash-tile-(in|out|cash)"/g)).to.have.length(3);
    expect(res.text).to.not.include("<!DOCTYPE");
  });

  it("GET /api/home/needs-you lists what needs you, and is empty when nothing does (#2381)", async () => {
    const asked = [];
    const withItems = (items) => ({ getNeedsYou: async (month, options) => (asked.push(options), items) });

    const empty = await request(appWith(createHomeRouter({ homeService: withItems([]) }))).get("/api/home/needs-you").expect(200);
    expect(empty.text.trim()).to.equal("");

    const some = await request(appWith(createHomeRouter({ homeService: withItems([{ kind: "review", month: "2026-12", count: 7 }]) })))
      .get("/api/home/needs-you")
      .expect(200);
    expect(some.text).to.include("7 to review in December");
    expect(asked[0].bankSite).to.equal(true);
  });

  it("GET /api/home/needs-you holds a Sync row back while the sync window is closed (#2396)", async () => {
    const homeService = { getNeedsYou: async () => [{ kind: "account", accountId: 2, name: "Checking", attention: { reason: "old", tone: "attention", word: "Not updated in 6 days", belowZero: false }, source: "sync", bankName: "Chase", action: "sync" }] };
    const app = express();
    app.use((req, _res, next) => {
      req.services = { get: (key) => (key === "checkInService" ? { getSyncStatus: async () => ({ hoursUntilNextSync: 19 }) } : container.get(key)) };
      next();
    });
    app.use(createHomeRouter({ homeService }));

    const res = await request(app).get("/api/home/needs-you").expect(200);

    expect(res.text).to.match(/<button[^>]*disabled[^>]*>SimpleFIN sync in 19h</);
  });

  it("GET /api/home/needs-you counts review as the Days tab does, from the real services", async () => {
    await seedAccounts();

    const res = await request(appWith(createHomeRouter())).get("/api/home/needs-you").expect(200);

    expect(res.text).to.include('data-testid="home-needs-you"');
    expect(res.text).to.match(/to review in|not updated|never imported/i);
  });

  it("the cards Home dropped are gone (#2381)", async () => {
    const app = appWith(createHomeRouter());
    for (const url of ["/api/home/cash-status", "/api/home/cushion", "/api/home/next-step", "/api/home/your-data"]) {
      await request(app).get(url).expect(404);
    }
  });

  describe("GET /api/cash-status/breakdown (#1287)", () => {
    const appWithErrors = () => {
      const app = appWith(createHomeRouter());
      app.use(errorHandler);
      return app;
    };

    it("sends one card's rows for the month and account types, as a fragment", async () => {
      await seedAccounts();

      const res = await request(appWithErrors())
        .get("/api/cash-status/breakdown?month=2026-01&cell=actual-revenue&accountTypes=cash")
        .expect(200);

      expect(res.text).to.include('data-testid="cash-breakdown"');
      expect(res.text).to.include('data-cell="actual-revenue"');
      expect(res.text).to.include("Pay");
      expect(res.text).to.match(/data-testid="cash-breakdown-total"[\s\S]*\$1,000\.00/);
      expect(res.text).to.not.include("Dinner");
      expect(res.text).to.not.include("<!DOCTYPE");
    });

    it("refuses a month or figure it does not know, naming the Cash figure, not the retired card (#2391)", async () => {
      const res = await request(appWithErrors()).get("/api/cash-status/breakdown?month=2026-01&cell=net-worth").expect(400);
      expect(JSON.stringify(res.body)).to.include("Choose a Cash figure.");
      await request(appWithErrors()).get("/api/cash-status/breakdown?month=Jan&cell=actual-revenue").expect(400);
    });

    it("refuses an account type it does not know (#2077)", async () => {
      await seedAccounts();
      const res = await request(appWithErrors())
        .get("/api/cash-status/breakdown?month=2026-01&cell=actual-revenue&accountTypes=bank")
        .expect(400);
      expect(res.body.error.message).to.equal("Choose account types by name.");
      await request(appWithErrors())
        .get("/api/cash-status/breakdown?month=2026-01&cell=actual-revenue&accountTypes=cash&accountTypes=")
        .expect(400);
    });

    it("keeps every known account type (#2077)", async () => {
      await seedAccounts();
      await request(appWithErrors())
        .get("/api/cash-status/breakdown?month=2026-01&cell=actual-revenue&accountTypes=cash&accountTypes=credit&accountTypes=investment")
        .expect(200);
    });
  });

  it("GET /api/home/now is gone with Where am I now (#1286)", async () => {
    await request(appWith(createHomeRouter())).get("/api/home/now").expect(404);
  });

  it("GET /api/home/ratio asks for a plan when there is none", async () => {
    await seedAccounts();

    const res = await request(appWith(createHomeRouter())).get("/api/home/ratio").expect(200);

    expect(res.text).to.include("Add your plan to see where you&#39;re headed");
  });

  describe("the Ratio card's saved view (#2201)", () => {
    const { ratioDollars } = require("../dist/services/ratioDollars");
    const current = {
      period: "x",
      periodLabel: "Actual",
      monthsIncluded: 1,
      averageIncome: 4000,
      actualAmounts: { needs: 2000, wants: 1200, savings: 800 },
      ratios: [
        { categoryName: "Needs", targetPercentage: 50, actualPercentage: 50, variance: 0 },
        { categoryName: "Wants", targetPercentage: 30, actualPercentage: 30, variance: 0 },
        { categoryName: "Savings", targetPercentage: 20, actualPercentage: 20, variance: 0 },
      ],
    };
    const homeService = {
      getRatio: (month) =>
        Promise.resolve({
          month,
          hasForecast: true,
          ruleActive: true,
          forecast: null,
          current,
          currentBlendsPlan: false,
          spent: 0,
          planned: 0,
          planItemsOutsideBuckets: false,
          dollars: ratioDollars(null, current),
          largestGap: null,
        }),
    };

    function jsonApp() {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.services = container;
        next();
      });
      app.use(createHomeRouter({ homeService }));
      app.use(errorHandler);
      return app;
    }

    beforeEach(async () => {
      await db.runAsync("DELETE FROM user_preferences WHERE preference_key = 'ratio.view'");
    });

    it("opens on Targets until a view is saved", async () => {
      const res = await request(jsonApp()).get("/api/home/ratio").expect(200);

      expect(res.text).to.include('data-ratio-view="targets"');
    });

    it("opens on the saved view", async () => {
      await container.get("userPreferenceService").setPreference("ratio.view", "gap");

      const res = await request(jsonApp()).get("/api/home/ratio").expect(200);

      expect(res.text).to.include('data-ratio-view="gap"');
    });

    it("ignores a stored value that names no view", async () => {
      await container.get("userPreferenceService").setPreference("ratio.view", "pie");

      const res = await request(jsonApp()).get("/api/home/ratio").expect(200);

      expect(res.text).to.include('data-ratio-view="targets"');
    });

    it("PUT /api/home/ratio/view saves the chosen view", async () => {
      const res = await request(jsonApp()).put("/api/home/ratio/view").send({ view: "scorecard" }).expect(200);

      expect(res.body).to.deep.equal({ view: "scorecard" });
      expect(await container.get("userPreferenceService").getPreference("ratio.view")).to.equal("scorecard");
    });

    it("PUT /api/home/ratio/view refuses anything but the four views", async () => {
      for (const view of ["pie", "", 3, null]) {
        await request(jsonApp()).put("/api/home/ratio/view").send({ view }).expect(400);
      }
      await request(jsonApp()).put("/api/home/ratio/view").expect(400);

      expect(await container.get("userPreferenceService").getPreference("ratio.view")).to.equal(null);
    });
  });

  it("GET /api/home/headed is gone with Where am I headed (#1289)", async () => {
    await request(appWith(createHomeRouter())).get("/api/home/headed").expect(404);
  });

  it("GET /api/home/months-chart draws Months › Overview's months as income, spending and net (#1289, #1858)", async () => {
    await seedAccounts();
    await db.runAsync("INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type) VALUES ('Salary', 500, 'monthly', 'cash', 'transaction')");

    const home = await request(appWith(createHomeRouter())).get("/api/home/months-chart").expect(200);

    expect(home.text).to.include('data-testid="home-flows-chart"');
    expect(home.text).to.not.include('id="dashboardChart"');
    expect(home.text).to.include('data-testid="home-months-chart-link"');
    expect(home.text).to.not.include("<!DOCTYPE");
  });

    it("GET /api/home/ratio?month= asks for that month, so Days can review a past one (#1291)", async () => {
    const asked = [];
    const stub = { getRatio: (month) => (asked.push(month), Promise.resolve({ month, hasForecast: false })) };
    const app = appWith(createHomeRouter({ homeService: stub }));

    await request(app).get("/api/home/ratio?month=2025-08").expect(200);
    await request(app).get("/api/home/ratio?month=nonsense").expect(200);
    await request(app).get("/api/home/ratio").expect(200);

    const current = new Date();
    const thisMonth = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}`;
    expect(asked).to.deep.equal(["2025-08", thisMonth, thisMonth]);
  });

  it("a failing card says so and still answers 200, so htmx swaps it in", async () => {
    const failing = {
      getRatio: () => Promise.reject(new Error("boom")),
      getHeadline: () => Promise.reject(new Error("boom")),
      getNeedsYou: () => Promise.reject(new Error("boom")),
    };
    const overviewChart = () => Promise.reject(new Error("boom"));
    const app = appWith(createHomeRouter({ homeService: failing, overviewChart }));

    for (const url of ["/api/home/headline", "/api/home/needs-you", "/api/home/ratio", "/api/home/months-chart"]) {
      const res = await request(app).get(url).expect(200);
      expect(res.text, url).to.include("Couldn&#39;t load this. Reload to try again.");
    }
  });
});
