const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const nodeCrypto = require("crypto");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { HouseholdSecretRepository } = require("../dist/repositories/HouseholdSecretRepository");
const { SecretStore, AesGcmSecretCipher } = require("../dist/services/SecretStore");
const { SimpleFinSyncService, SIMPLEFIN_SECRET_NAME } = require("../dist/services/SimpleFinSyncService");
const { getTestDatabasePath } = require("./helpers/testDatabase");

/**
 * First run leads with SimpleFIN (#795): Connect your bank → mapping → ratio.
 *
 * SimpleFIN is stubbed at fetch; everything behind it (SecretStore, the live-connections
 * routes, the importer, the ratio) is real.
 */

const CLAIM_URL = "https://bridge.simplefin.org/simplefin/claim/first-run-secret";
const SETUP_TOKEN = Buffer.from(CLAIM_URL).toString("base64");
const ACCESS_URL = "https://firstrun:secret@bridge.simplefin.org/simplefin";
const NOW = new Date("2026-10-19T15:00:00Z");
const POSTED = Date.parse("2026-10-10T12:00:00Z") / 1000;

const SURFACE = "surface=first-run";
const BASE = "/api/live-connections/simplefin";

function json(status, body) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

describe("First run leads with SimpleFIN (#795)", function () {
  let app;
  let dbManager;
  let container;
  let secretStore;
  let preferences;
  let fetchCalls;
  let respond;

  const fetchStub = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), init });
    return respond(String(url), init);
  };

  function simplefinAccounts(accounts, errlist = []) {
    return {
      errlist,
      connections: [{ conn_id: "CON-1", name: "First Bank" }],
      accounts: accounts.map((a) => ({ currency: "USD", conn_id: "CON-1", balance: "100.00", transactions: [], ...a })),
    };
  }

  /** Answers the claim with the Access URL and /accounts with `accounts`. */
  function simplefinServer(accounts, errlist) {
    return (url) => (url.includes("/claim/") ? json(200, ACCESS_URL) : json(200, simplefinAccounts(accounts, errlist)));
  }

  const spend = (id, amount, description) => ({ id, posted: POSTED, amount, description });

  async function onboardingDone() {
    return (await preferences.getPreference("onboarding_completed")) === "true";
  }

  async function connectAndMap(accounts) {
    respond = simplefinServer(accounts);
    const res = await request(app)
      .post(`${BASE}/connect`)
      .type("form")
      .send({ setup_token: SETUP_TOKEN, surface: "first-run" });
    expect(res.status).to.equal(200);
    return res;
  }

  function linkBody(rows) {
    return `${SURFACE}&${rows.map(({ id, name }) => `external_id=${id}&institution=First+Bank&account_id=new&new_name=${encodeURIComponent(name)}&new_type=cash`).join("&")}`;
  }

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("first-run-simplefin"));
    await dbManager.waitUntilReady();

    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    preferences = container.get("userPreferenceService");
    secretStore = new SecretStore(
      new HouseholdSecretRepository(dbManager),
      new AesGcmSecretCipher(nodeCrypto.randomBytes(32).toString("hex")),
    );
    container.override(
      "simpleFinSyncService",
      new SimpleFinSyncService(
        container.get("bankLiveConnectionService"),
        container.get("transactionService"),
        secretStore,
        fetchStub,
        () => NOW,
        container.get("bankBalanceService"),
        container.get("investmentHoldingRepository"),
        container.get("simpleFinUsageService"),
      ),
    );

    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    const firstRunPath = path.resolve(__dirname, "../dist/routes/firstRun.js");
    const liveConnectionsPath = path.resolve(__dirname, "../dist/routes/liveConnections.js");
    delete require.cache[firstRunPath];
    delete require.cache[liveConnectionsPath];
    app.use("/first-run", require(firstRunPath).createFirstRunRouter());
    app.use("/api", require(liveConnectionsPath).default);
  });

  beforeEach(async function () {
    fetchCalls = [];
    respond = () => json(500, "unexpected call");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM bank_live_connections");
    await dbManager.runAsync("DELETE FROM simplefin_requests");
    await dbManager.runAsync("DELETE FROM accounts");
    await dbManager.runAsync("DELETE FROM user_preferences WHERE preference_key = 'onboarding_completed'");
    await secretStore.delete(SIMPLEFIN_SECRET_NAME);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  describe("GET /first-run", function () {
    it("explains fi-fore before it asks for anything (#2298)", async function () {
      const res = await request(app).get("/first-run");

      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="start-page"');
      expect(res.text).to.not.include('data-testid="first-run-token"');
      expect(res.text).to.include("On this computer only. No fi-fore account, no tracking.");
    });

    it("counts as having seen How fi-fore works, so it isn't shown again at launch (#2299)", async function () {
      await request(app).get("/first-run");
      expect(await container.get("userPreferenceService").getPreference("how_it_works_seen")).to.equal("true");
    });

    it("hides the accounts panel until the household has an account (#2298)", async function () {
      expect((await request(app).get("/first-run")).text).to.match(/<div class="how"[^>]* data-no-accounts/);
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Everyday', 'cash')");
      expect((await request(app).get("/first-run")).text).to.not.match(/<div class="how"[^>]* data-no-accounts/);
    });
  });

  describe("GET /first-run/connect", function () {
    it("is Connect your bank: intro, token field, Bridge link, one primary Connect", async function () {
      const res = await request(app).get("/first-run/connect");

      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="first-run-connect"');
      expect(res.text).to.include("Connect your bank");
      expect(res.text).to.include(
        "fi-fore pulls your transactions through SimpleFIN Bridge. You pay them about $15/yr; your bank login never reaches fi-fore.",
      );
      expect(res.text).to.include('data-testid="first-run-token"');
      expect(res.text).to.include("https://bridge.simplefin.org/");
      expect(res.text).to.include('data-testid="first-run-connect-submit"');
      expect(res.text.match(/btn btn-primary/g)).to.have.length(1);
    });

    it("leads back to the start page, with CSV for a bank SimpleFIN doesn't cover", async function () {
      const res = await request(app).get("/first-run/connect");

      expect(res.text).to.match(/href="\/first-run"[^>]*data-testid="first-run-back"/);
      expect(res.text).to.match(/href="\/first-run\/csv"[^>]*data-testid="first-run-csv-link"[^>]*>No SimpleFIN\? Import a CSV instead</);
      expect(res.text).to.not.include("/onboarding");
      expect(res.text).to.not.include("simplefin-mapping-cancel");
    });

    it("posts the token to the live-connections route, tagged as first run", async function () {
      const res = await request(app).get("/first-run/connect");

      expect(res.text).to.include('hx-post="/api/live-connections/simplefin/connect"');
      expect(res.text).to.match(/hx-vals='\{"surface":\s*"first-run"\}'/);
      expect(res.text).to.include('data-controller="live-connections"');
      expect(res.text).to.include("/live-connections-controller.js");
    });

    for (const url of ["/first-run", "/first-run/connect"]) {
      it(`resumes ${url} at the mapping when a token was already used`, async function () {
        await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
        respond = simplefinServer([{ id: "SF-1", name: "Checking" }]);

        const res = await request(app).get(url);

        expect(res.text).to.include('data-testid="simplefin-mapping"');
        expect(res.text).to.not.include('data-testid="first-run-token"');
        expect(res.text).to.not.include('data-testid="start-page"');
      });
    }
  });

  describe("GET /first-run when the account list can't load", function () {
    it("offers Try again instead of the token form, which a used token can't satisfy", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      respond = () => json(500, "down");

      const res = await request(app).get("/first-run/connect");

      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="first-run-try-again"');
      expect(res.text).to.not.include('data-testid="first-run-token"');
    });
  });

  describe("GET /first-run/csv", function () {
    it("is today's CSV flow, with no link to /onboarding", async function () {
      const res = await request(app).get("/first-run/csv");

      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="first-run-upload"');
      expect(res.text).to.include('action="/first-run/upload"');
      expect(res.text).to.not.include("/onboarding");
    });
  });

  describe("POST /first-run/skip", function () {
    it("marks onboarding complete and opens Home (#1168)", async function () {
      expect(await onboardingDone()).to.equal(false);

      const res = await request(app).post("/first-run/skip");

      expect(res.status).to.equal(303);
      expect(res.headers.location).to.equal("/home");
      expect(await onboardingDone()).to.equal(true);
    });
  });

  describe("Connect", function () {
    it("says what to paste when the token is empty, without calling SimpleFIN", async function () {
      const res = await request(app).post(`${BASE}/connect`).type("form").send({ setup_token: "  ", surface: "first-run" });

      expect(res.status).to.equal(400);
      expect(res.text).to.include("alert-error");
      expect(res.text).to.include("Paste the setup token from SimpleFIN Bridge.");
      expect(fetchCalls).to.have.length(0);
    });

    it("shows the existing error inline for a used or bad token", async function () {
      respond = () => json(403, "used");

      const res = await request(app).post(`${BASE}/connect`).type("form").send({ setup_token: SETUP_TOKEN, surface: "first-run" });

      expect(res.status).to.be.at.least(400);
      expect(res.text).to.include("SimpleFIN didn&#39;t accept this token. Each token works once — create a new one.");
    });

    it("lists the accounts with every one preset to New account and one Link accounts and sync", async function () {
      const res = await connectAndMap([
        { id: "SF-1", name: "Everyday Checking" },
        { id: "SF-2", name: "Quicksilver Card", balance: "-20.00" },
      ]);

      expect(res.text).to.include('data-testid="simplefin-mapping"');
      expect(res.text).to.include("Link accounts and sync");
      expect(res.text.match(/<option value="new"[^>]* selected>/g)).to.have.length(2);
      expect(res.text.match(/data-testid="simplefin-link-and-sync"/g)).to.have.length(1);
      expect(res.text).to.not.include("/onboarding");
    });

    it("says so when SimpleFIN returns no accounts, and offers to check again", async function () {
      const res = await connectAndMap([]);

      expect(res.text).to.include("SimpleFIN didn&#39;t return any accounts. Add one at SimpleFIN Bridge, then try again.");
      expect(res.text).to.include("hx-get=\"/api/live-connections/simplefin/accounts\"");
    });
  });

  describe("Link accounts and sync", function () {
    it("lands on the ratio with the synced count, the review link, and onboarding complete", async function () {
      respond = () =>
        json(
          200,
          simplefinAccounts([
            {
              id: "SF-1",
              name: "Everyday Checking",
              transactions: [spend("T-1", "-30.00", "Coffee"), spend("T-2", "2000.00", "Payroll")],
            },
          ]),
        );
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);

      const res = await request(app)
        .post(`${BASE}/link`)
        .type("form")
        .send(linkBody([{ id: "SF-1", name: "Everyday Checking" }]));

      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="first-run-ratio"');
      expect(res.text).to.include("SimpleFIN synced 2 transactions from 1 account.");
      expect(res.text).to.match(/href="\/days\?month=2026-10&amp;tab=review" data-testid="first-run-next-step">Plan from your charges</);
      expect(res.text.match(/btn btn-primary/g)).to.have.length(1);
      expect(res.text).to.not.include('data-testid="first-run-sync-hint"');
      expect(res.text).to.not.include("/onboarding");
      expect(await onboardingDone()).to.equal(true);
    });

    it("keeps the ratio from what synced and names the accounts that failed", async function () {
      respond = () =>
        json(
          200,
          simplefinAccounts(
            [
              { id: "SF-1", name: "Everyday Checking", transactions: [spend("T-1", "-30.00", "Coffee")] },
              { id: "SF-BAD", name: "Broken Card", transactions: [] },
            ],
            [{ code: "act.auth", msg: "Card needs re-authentication at the bank.", account_id: "SF-BAD" }],
          ),
        );
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);

      const res = await request(app)
        .post(`${BASE}/link`)
        .type("form")
        .send(
          linkBody([
            { id: "SF-1", name: "Everyday Checking" },
            { id: "SF-BAD", name: "Broken Card" },
          ]),
        );

      expect(res.text).to.include('data-testid="first-run-ratio"');
      expect(res.text).to.include("SimpleFIN synced 1 transaction from 1 account.");
      expect(res.text).to.match(/alert alert-warning[^>]*>[^<]*Broken Card/);
      expect(res.text).to.not.match(/alert alert-warning[^>]*>[^<]*Everyday Checking/);
    });

    it("counts a synced deposit with no category as income, yet says nothing was spent (#1501)", async function () {
      respond = () =>
        json(200, simplefinAccounts([{ id: "SF-1", name: "Everyday Checking", transactions: [spend("T-1", "2000.00", "Payroll")] }]));
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);

      const res = await request(app)
        .post(`${BASE}/link`)
        .type("form")
        .send(linkBody([{ id: "SF-1", name: "Everyday Checking" }]));

      expect(res.text).to.match(/data-testid="first-run-ratio-months"[^<]*\$2,000\.00\/mo income/);
      expect(res.text).to.include("No spending found in those months yet");
      expect(res.text).to.include("SimpleFIN synced 1 transaction from 1 account.");
    });

    it("still reaches the ratio page when the account has no transactions at all", async function () {
      respond = () => json(200, simplefinAccounts([{ id: "SF-1", name: "Everyday Checking" }]));
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);

      const res = await request(app)
        .post(`${BASE}/link`)
        .type("form")
        .send(linkBody([{ id: "SF-1", name: "Everyday Checking" }]));

      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="first-run-ratio"');
      expect(res.text).to.include("SimpleFIN synced 0 transactions from 1 account.");
      expect(res.text).to.include("No spending found");
    });
  });
});
