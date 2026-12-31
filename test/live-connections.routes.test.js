const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const nodeCrypto = require("crypto");
const path = require("path");
const util = require("util");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { HouseholdSecretRepository } = require("../dist/repositories/HouseholdSecretRepository");
const { SecretStore, AesGcmSecretCipher } = require("../dist/services/SecretStore");
const { SimpleFinSyncService, SIMPLEFIN_SECRET_NAME } = require("../dist/services/SimpleFinSyncService");
const { BankBalanceService } = require("../dist/services/BankBalanceService");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const liveConnectionsRouteModulePath = path.resolve(
  __dirname,
  "../dist/routes/liveConnections.js",
);

const CLAIM_URL = "https://bridge.simplefin.org/simplefin/claim/route-claim-secret";
const SETUP_TOKEN = Buffer.from(CLAIM_URL).toString("base64");
const ACCESS_URL = "https://routeuser:routepass@bridge.simplefin.org/simplefin";
const NOW = new Date("2026-10-19T15:00:00Z");

const MALFORMED = "That isn&#39;t a SimpleFIN setup token. Copy it again from SimpleFIN Bridge.";
const REJECTED = "SimpleFIN didn&#39;t accept this token. Each token works once — create a new one.";
const UNREACHABLE = "Couldn&#39;t reach SimpleFIN. Your token may not have been used — try again.";

function createLiveConnectionsApp() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  delete require.cache[liveConnectionsRouteModulePath];
  const liveConnectionsRoutes = require(liveConnectionsRouteModulePath).default;
  app.use("/api", liveConnectionsRoutes);

  return app;
}

function json(status, body) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

describe("live-connections routes", function () {
  let app;
  let dbManager;
  let container;
  let bankService;
  let connectionService;
  let accountRepository;
  let secretStore;
  let fetchCalls;
  let respond;
  let counter = 0;

  const fetchStub = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), init });
    return respond(String(url), init);
  };

  before(async function () {
    const testDbPath = getTestDatabasePath("live-connections-routes");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    await dbManager.waitUntilReady();

    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);

    bankService = container.get("bankService");
    connectionService = container.get("bankLiveConnectionService");
    accountRepository = container.get("accountRepository");
    secretStore = new SecretStore(
      new HouseholdSecretRepository(dbManager),
      new AesGcmSecretCipher(nodeCrypto.randomBytes(32).toString("hex")),
    );
    const balanceService = new BankBalanceService(container.get("bankBalanceSnapshotRepository"), accountRepository, () => NOW);
    container.override("bankBalanceService", balanceService);
    container.override(
      "simpleFinSyncService",
      new SimpleFinSyncService(connectionService, container.get("transactionService"), secretStore, fetchStub, () => NOW, balanceService, container.get("investmentHoldingRepository"), container.get("simpleFinUsageService")),
    );

    app = createLiveConnectionsApp();
  });

  beforeEach(async function () {
    fetchCalls = [];
    respond = () => json(500, "unexpected call");
    counter++;
    await dbManager.runAsync("DELETE FROM bank_live_connections");
    await dbManager.runAsync("DELETE FROM simplefin_requests");
    await secretStore.delete(SIMPLEFIN_SECRET_NAME);
  });

  after(async function () {
    if (dbManager) {
      await dbManager.close();
    }
    if (container) {
      container.clearAll();
    }
  });

  async function createAccount(name) {
    const bankId = await bankService.createBank(`${name} Bank`, null);
    const accountId = await accountRepository.createAccount(name, "cash");
    await accountRepository.updateAccount(accountId, { bank_id: bankId });
    return accountId;
  }

  async function createLinkedAccount(name, externalAccountId) {
    const accountId = await createAccount(name);
    await connectionService.createConnection(accountId, "simplefin", externalAccountId);
    return accountId;
  }

  function simplefinAccounts(accounts) {
    return {
      errlist: [],
      connections: [{ conn_id: "CON-1", name: "First Bank" }],
      accounts: accounts.map((a) => ({ currency: "USD", conn_id: "CON-1", transactions: [], ...a })),
    };
  }

  /** Answers the claim with the Access URL and /accounts with `accounts`. */
  function simplefinServer(accounts) {
    return (url) => (url.includes("/claim/") ? json(200, ACCESS_URL) : json(200, simplefinAccounts(accounts)));
  }

  async function linkCount() {
    return (await connectionService.getAll()).length;
  }

  describe("GET /api/live-connections", function () {
    it("is Bank connections: no token form, no CSV link, and Connect SimpleFIN points at the hub (#737)", async function () {
      const res = await request(app).get("/api/live-connections");
      expect(res.status).to.equal(200);
      expect(res.text).to.not.include("<h2>Bank connections</h2>");
      expect(res.text).to.include("No bank connected.");
      expect(res.text).to.include('data-testid="empty-state-action"');
      expect(res.text).to.include('href="/api/import?option=sync"');
      expect(res.text).to.not.include('data-testid="simplefin-token-input"');
      expect(res.text).to.not.include('data-testid="import-csv-link"');
      expect(res.text).to.include("/live-connections-controller.js");
    });

    it("shows the SimpleFIN header and a row per linked account once connected", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const accountId = await createLinkedAccount(`Route Checking ${counter}`, "ACT-ROUTE");

      const res = await request(app).get("/api/live-connections");

      expect(res.status).to.equal(200);
      for (const id of ["simplefin-sync-now", "simplefin-manage", "simplefin-disconnect", `unlink-connection-${accountId}`]) {
        expect(res.text).to.include(`data-testid="${id}"`);
      }
      expect(res.text).to.include(`live-connection-row-${accountId}`);
      expect(res.text).to.include(`Route Checking ${counter} Bank`);
      expect(res.text).not.to.include('data-testid="simplefin-token-input"');
    });

    it("no longer tells the user to contact an administrator", async function () {
      const res = await request(app).get("/api/live-connections");
      expect(res.text).not.to.include("admin-assisted-notice");
      expect(res.text).not.to.match(/administrator|Teller/i);
    });

    describe("?manage=accounts, Add account's way in once connected (#1294)", function () {
      it("opens the page on SimpleFIN's account mapping", async function () {
        await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
        respond = simplefinServer([{ id: "SF-ADD", name: "New Card", balance: "-12.00" }]);

        const res = await request(app).get("/api/live-connections?manage=accounts");

        expect(res.status).to.equal(200);
        expect(res.text).to.not.include("<h2>Bank connections</h2>");
        expect(res.text).to.include('data-testid="simplefin-map-row-SF-ADD"');
        expect(res.text).to.include('data-testid="simplefin-mapping-cancel"');
      });

      it("shows the usual page, saying why, when SimpleFIN can't list the accounts", async function () {
        await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
        respond = () => json(500, "down");

        const res = await request(app).get("/api/live-connections?manage=accounts");

        expect(res.status).to.equal(200);
        expect(res.text).to.include('data-testid="simplefin-manage"');
        expect(res.text).to.include("SimpleFIN returned an error (HTTP 500). Try again later.");
      });

      it("asks for nothing from SimpleFIN while no bank is connected", async function () {
        const res = await request(app).get("/api/live-connections?manage=accounts");

        expect(res.status).to.equal(200);
        expect(res.text).to.include("No bank connected.");
        expect(fetchCalls).to.have.length(0);
      });
    });
  });

  describe("POST /api/live-connections/simplefin/connect", function () {
    it("offers manual add with the Import hub's connect error (#1294)", async function () {
      const res = await request(app)
        .post("/api/live-connections/simplefin/connect")
        .type("form")
        .send({ setup_token: "not a token!", surface: "import" });

      expect(res.status).to.equal(400);
      expect(res.text).to.include(MALFORMED);
      expect(res.text).to.match(/href="\/api\/accounts\?from=import&add=manual"[^>]*data-testid="simplefin-connect-manual-add"/);
      expect(res.text).not.to.include("not a token!");
    });

    it("hands the Import window's manual add to the main window (#1294)", async function () {
      const res = await request(app)
        .post("/api/live-connections/simplefin/connect")
        .type("form")
        .send({ setup_token: "not a token!", surface: "import", standalone: "true" });

      expect(res.text).to.match(/data-action="show-in-main-window"[^>]*data-testid="simplefin-connect-manual-add"/);
    });

    it("claims the token, stores the Access URL before mapping, and lists the accounts", async function () {
      const name = `Joint Savings ${counter}`;
      const accountId = await createAccount(name);
      respond = simplefinServer([{ id: "SF-1", name, balance: "1234.50" }]);

      const res = await request(app)
        .post("/api/live-connections/simplefin/connect")
        .type("form")
        .send({ setup_token: SETUP_TOKEN });

      expect(res.status).to.equal(200);
      expect(await secretStore.get(SIMPLEFIN_SECRET_NAME)).to.equal(ACCESS_URL);
      expect(await linkCount()).to.equal(0);
      expect(res.text).to.include('data-testid="simplefin-map-row-SF-1"');
      expect(res.text).to.include("First Bank");
      expect(res.text).to.include("1,234.50");
      expect(res.text).to.match(new RegExp(`<option value="${accountId}"[^>]*selected[^>]*>`));
      expect(res.text).to.include("suggested");
      expect(res.text).to.include('data-testid="simplefin-link-and-sync"');
    });

    for (const [label, input, server, message, status] of [
      ["a malformed token", "not a token!", () => json(200, ACCESS_URL), MALFORMED, 400],
      ["a rejected token", SETUP_TOKEN, () => json(403, "Forbidden"), REJECTED, 502],
      ["an unreachable SimpleFIN", SETUP_TOKEN, () => { throw new TypeError("fetch failed"); }, UNREACHABLE, 502],
    ]) {
      it(`shows its own error for ${label} and saves nothing`, async function () {
        respond = server;

        const res = await request(app)
          .post("/api/live-connections/simplefin/connect")
          .type("form")
          .send({ setup_token: input });

        expect(res.status).to.equal(status);
        expect(res.text).to.include("alert-error");
        expect(res.text).to.include(message);
        expect(await secretStore.get(SIMPLEFIN_SECRET_NAME)).to.equal(null);
        expect(await linkCount()).to.equal(0);
      });
    }

    it("keeps the Access URL and offers Manage accounts when listing fails after the claim", async function () {
      respond = (url) => (url.includes("/claim/") ? json(200, ACCESS_URL) : json(500, "down"));

      const res = await request(app)
        .post("/api/live-connections/simplefin/connect")
        .type("form")
        .send({ setup_token: SETUP_TOKEN });

      expect(res.status).to.equal(200);
      expect(await secretStore.get(SIMPLEFIN_SECRET_NAME)).to.equal(ACCESS_URL);
      expect(res.text).to.include('data-testid="simplefin-manage"');
      expect(res.text).to.include("SimpleFIN returned an error (HTTP 500). Try again later.");
      expect(res.text).not.to.include('data-testid="simplefin-token-input"');
    });

    it("still answers inline when the page can't load after a claim whose listing failed", async function () {
      respond = (url) => (url.includes("/claim/") ? json(200, ACCESS_URL) : json(500, "down"));
      const real = container.get("simpleFinSyncService");
      const failing = Object.create(real);
      failing.isConnected = async () => {
        throw new Error("database is locked");
      };
      container.override("simpleFinSyncService", failing);
      try {
        const res = await request(app)
          .post("/api/live-connections/simplefin/connect")
          .type("form")
          .send({ setup_token: SETUP_TOKEN });

        expect(res.status).to.equal(500);
        expect(res.text).to.include("alert-error");
        expect(res.text).to.include("SimpleFIN is connected, but this page couldn&#39;t load. Reload it.");
        expect(await secretStore.get(SIMPLEFIN_SECRET_NAME)).to.equal(ACCESS_URL);
      } finally {
        container.override("simpleFinSyncService", real);
      }
    });

    it("treats an empty paste as a malformed token, without calling SimpleFIN", async function () {
      const res = await request(app).post("/api/live-connections/simplefin/connect").type("form").send({});
      expect(res.status).to.equal(400);
      expect(res.text).to.include(MALFORMED);
      expect(fetchCalls).to.have.length(0);
    });
  });

  describe("POST /api/live-connections/simplefin/link", function () {
    it("saves the mapping, runs the first sync, and summarizes it", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const linkedId = await createAccount(`Link Checking ${counter}`);
      const day = Date.parse("2026-10-10T12:00:00Z") / 1000;
      respond = () =>
        json(200, simplefinAccounts([
          { id: "SF-1", name: "Checking", transactions: [
            { id: `T1-${counter}`, posted: day, amount: "-1.00", description: "A" },
            { id: `T2-${counter}`, posted: day, amount: "-2.00", description: "B" },
          ] },
          { id: "SF-2", name: "Skipped" },
        ]));

      const res = await request(app)
        .post("/api/live-connections/simplefin/link")
        .type("form")
        .send(`external_id=SF-1&account_id=${linkedId}&external_id=SF-2&account_id=`);

      expect(res.status).to.equal(200);
      expect(await connectionService.getByAccountId(linkedId)).to.include({
        provider: "simplefin",
        external_account_id: "SF-1",
        sync_status: "connected",
      });
      expect(await linkCount()).to.equal(1);
      expect(res.text).to.include('data-testid="simplefin-sync-result"');
      expect(res.text).to.include("Imported 2 transactions across 1 account.");
      expect(res.text).to.include(`live-connection-row-${linkedId}`);
    });

    it("links an account with CSV history in one click and imports only what the CSV doesn't hold (#2173)", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const name = `Csv Checking ${counter}`;
      const linkedId = await createAccount(name);
      await dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-10-05', ?, 'CSV ROW', -1, 'X')",
        [linkedId],
      );
      const posted = (day) => Date.parse(`${day}T12:00:00Z`) / 1000;
      respond = () =>
        json(200, simplefinAccounts([
          { id: "SF-1", name: "Checking", transactions: [
            { id: `H1-${counter}`, posted: posted("2026-10-05"), amount: "-1.00", description: "Csv Row" },
            { id: `H2-${counter}`, posted: posted("2026-10-10"), amount: "-2.00", description: "NEW" },
          ] },
        ]));

      const res = await request(app).post("/api/live-connections/simplefin/link").type("form").send(`external_id=SF-1&account_id=${linkedId}`);

      expect(res.status).to.equal(200);
      expect(res.text).to.include("Imported 1 transaction across 1 account.");
      const stored = await dbManager.allAsync("SELECT date, external_id FROM transactions WHERE account_id = ? ORDER BY date", [linkedId]);
      expect(stored).to.deep.equal([
        { date: "2026-10-05", external_id: null },
        { date: "2026-10-10", external_id: `H2-${counter}` },
      ]);
    });

    it("saves a mapping of more than 20 accounts, past the form parser's array limit", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const linkedId = await createAccount(`Many ${counter}`);
      const ids = Array.from({ length: 25 }, (_, i) => `SF-${i}`);
      respond = () => json(200, simplefinAccounts(ids.map((id) => ({ id, name: id }))));
      const rows = ids.map((id, i) => `external_id=${id}&account_id=${i === 24 ? linkedId : ""}`);

      const res = await request(app).post("/api/live-connections/simplefin/link").type("form").send(rows.join("&"));

      expect(res.status).to.equal(200);
      expect(await connectionService.getByAccountId(linkedId)).to.include({ external_account_id: "SF-24" });
    });

    it("leaves every link alone for a post with no mapping rows", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const linkedId = await createLinkedAccount(`Empty Post ${counter}`, "SF-1");
      respond = () => json(200, simplefinAccounts([{ id: "SF-1", name: "A" }]));

      const res = await request(app).post("/api/live-connections/simplefin/link").type("form").send("");

      expect(res.status).to.equal(200);
      expect(await connectionService.getByAccountId(linkedId)).to.include({ external_account_id: "SF-1" });
    });

    it("says the accounts are linked when only the sync after saving fails", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const linkedId = await createAccount(`Sync Throws ${counter}`);
      const real = container.get("simpleFinSyncService");
      const failing = Object.create(real);
      failing.sync = async () => {
        throw new Error("disk I/O error");
      };
      container.override("simpleFinSyncService", failing);
      try {
        const res = await request(app)
          .post("/api/live-connections/simplefin/link")
          .type("form")
          .send(`external_id=SF-1&account_id=${linkedId}`);

        expect(res.status).to.equal(200);
        expect(res.text).to.include("Accounts linked, but the sync failed. Sync now runs it again.");
        expect(res.text).to.include(`live-connection-row-${linkedId}`);
      } finally {
        container.override("simpleFinSyncService", real);
      }
    });

    it("rejects one fi-fore account mapped twice, saving nothing", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const id = await createAccount(`Twice ${counter}`);

      const res = await request(app)
        .post("/api/live-connections/simplefin/link")
        .type("form")
        .send(`external_id=SF-1&account_id=${id}&external_id=SF-2&account_id=${id}`);

      expect(res.status).to.equal(400);
      expect(res.text).to.include("alert-error");
      expect(await linkCount()).to.equal(0);
      expect(fetchCalls).to.have.length(0);
    });

    it("creates a row's new account under its institution's bank, links it and runs the first sync", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const name = `New Card ${counter}`;
      const day = Date.parse("2026-10-10T12:00:00Z") / 1000;
      respond = () =>
        json(200, simplefinAccounts([
          { id: "SF-1", name: "Card", transactions: [{ id: `N1-${counter}`, posted: day, amount: "-9.00", description: "A" }] },
        ]));

      const res = await request(app)
        .post("/api/live-connections/simplefin/link")
        .type("form")
        .send({ external_id: "SF-1", account_id: "new", new_name: name, new_type: "credit", institution: `Bank ${counter}` });

      expect(res.status).to.equal(200);
      const created = await accountRepository.getAccountByName(name);
      expect(created).to.include({ account_type: "credit" });
      expect(await connectionService.getByAccountId(created.id)).to.include({ external_account_id: "SF-1", sync_status: "connected" });
      expect(res.text).to.include(`live-connection-row-${created.id}`);
      expect(res.text).to.include(`Bank ${counter}`);
      expect(res.text).to.include("Imported 1 transaction across 1 account.");
    });

    it("reads each row's new-account fields by position, past the form parser's array limit", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const ids = Array.from({ length: 25 }, (_, i) => `SF-${i}`);
      respond = () => json(200, simplefinAccounts(ids.map((id) => ({ id, name: id }))));
      const rows = ids.map(
        (id, i) =>
          `external_id=${id}&account_id=${i === 24 ? "new" : ""}&new_name=Many New ${i} ${counter}&new_type=${i === 24 ? "investment" : "cash"}&institution=`,
      );

      const res = await request(app).post("/api/live-connections/simplefin/link").type("form").send(rows.join("&"));

      expect(res.status).to.equal(200);
      const created = await accountRepository.getAccountByName(`Many New 24 ${counter}`);
      expect(created).to.include({ account_type: "investment", bank_id: null });
      expect(await connectionService.getByAccountId(created.id)).to.include({ external_account_id: "SF-24" });
      expect(await accountRepository.getAccountByName(`Many New 23 ${counter}`)).to.equal(null);
    });

    it("rejects a new account named like an existing one inline, creating and linking nothing", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const existing = `Taken ${counter}`;
      await createAccount(existing);
      const linkedId = await createAccount(`Other ${counter}`);

      const res = await request(app)
        .post("/api/live-connections/simplefin/link")
        .type("form")
        .send(
          `external_id=SF-1&account_id=${linkedId}&new_name=x&new_type=cash&institution=` +
            `&external_id=SF-2&account_id=new&new_name=${existing.toUpperCase()}&new_type=cash&institution=Fresh ${counter}`,
        );

      expect(res.status).to.equal(409);
      expect(res.text).to.match(/class="alert alert-error">[^<]*TAKEN/);
      expect(await bankService.getAllBanks()).to.satisfy((banks) => !banks.some((b) => b.name === `Fresh ${counter}`));
      expect(await linkCount()).to.equal(0);
      expect(fetchCalls).to.have.length(0);
    });

    it("rejects a new-account row whose name or type is missing from the post", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);

      const res = await request(app)
        .post("/api/live-connections/simplefin/link")
        .type("form")
        .send("external_id=SF-1&account_id=new");

      expect(res.status).to.equal(400);
      expect(res.text).to.include("alert-error");
      expect(await linkCount()).to.equal(0);
    });
  });

  describe("POST /api/live-connections/simplefin/sync", function () {
    it("syncs every linked account at once and summarizes it", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      await createLinkedAccount(`Sync A ${counter}`, "SF-A");
      await createLinkedAccount(`Sync B ${counter}`, "SF-B");
      const day = Date.parse("2026-10-10T12:00:00Z") / 1000;
      respond = () =>
        json(200, simplefinAccounts([
          { id: "SF-A", name: "A", transactions: [{ id: `SA-${counter}`, posted: day, amount: "-1.00", description: "A" }] },
          { id: "SF-B", name: "B" },
        ]));

      const res = await request(app).post("/api/live-connections/simplefin/sync");

      expect(res.status).to.equal(200);
      expect(fetchCalls.length).to.be.greaterThan(0);
      expect(res.text).to.include("alert-success");
      expect(res.text).to.include("Imported 1 transaction across 2 accounts.");
    });

    it("tells the user how many charges are still pending at the bank (#742)", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      await createLinkedAccount(`Pending ${counter}`, "SF-P");
      const day = Date.parse("2026-10-10T12:00:00Z") / 1000;
      respond = () =>
        json(200, simplefinAccounts([
          { id: "SF-P", name: "P", transactions: [
            { id: `PP1-${counter}`, posted: day, amount: "-1.00", description: "A", pending: true },
            { id: `PP2-${counter}`, posted: day, amount: "-2.00", description: "B", pending: true },
            { id: `PP3-${counter}`, posted: day, amount: "-3.00", description: "C" },
          ] },
        ]));

      const res = await request(app).post("/api/live-connections/simplefin/sync");

      expect(res.text).to.include("Imported 1 transaction across 1 account.");
      expect(res.text).to.include('data-testid="simplefin-pending-note"');
      expect(res.text).to.include("2 charges are pending at your bank");
    });

    describe("rows SimpleFIN sent that can't be read (#198)", function () {
      const syncWithUnreadableRow = async (name, externalId, body) => {
        await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
        await createLinkedAccount(`${name} ${counter}`, externalId);
        const day = Date.parse("2026-10-10T12:00:00Z") / 1000;
        respond = () =>
          json(200, simplefinAccounts([
            { id: externalId, name, transactions: [
              { id: `${externalId}-OK-${counter}`, posted: day, amount: "-1.00", description: "Readable" },
              { id: `${externalId}-BAD-${counter}`, posted: day, amount: "abc", description: "Unreadable" },
            ] },
          ]));
        const req = request(app).post("/api/live-connections/simplefin/sync");
        return body ? req.type("form").send(body) : req;
      };

      it("says how many rows were skipped in the sync summary", async function () {
        const res = await syncWithUnreadableRow("Unreadable", "SF-U");

        expect(res.text).to.include("Imported 1 transaction across 1 account.");
        expect(res.text).to.include("1 row couldn't be read and was skipped.");
      });

      it("says how many rows were left out on the first-run ratio page", async function () {
        const res = await syncWithUnreadableRow("First Unreadable", "SF-FU", { surface: "first-run" });

        expect(res.text).to.include('data-testid="first-run-import-summary"');
        expect(res.text).to.include("1 row couldn't be read and was left out");
      });
    });

    it("answers a sync from the Import hub with the hub's panel and Review and reconcile (#735)", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      await createLinkedAccount(`Hub Sync ${counter}`, "SF-H");
      const day = Date.parse("2026-10-10T12:00:00Z") / 1000;
      respond = () =>
        json(200, simplefinAccounts([
          { id: "SF-H", name: "H", transactions: [{ id: `SH-${counter}`, posted: day, amount: "-1.00", description: "H" }] },
        ]));

      const res = await request(app)
        .post("/api/live-connections/simplefin/sync")
        .type("form")
        .send({ surface: "import", standalone: "true" });

      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="import-hub-sync-now"');
      expect(res.text).to.not.include('data-testid="simplefin-disconnect"');
      expect(res.text).to.include("Imported 1 transaction across 1 account.");
      expect(res.text).to.include('data-testid="import-review-and-reconcile"');
      expect(res.text).to.include('data-path="/days?tab=review"');
    });

    it("shows a needs_reauth row, then clears it once SimpleFIN stops reporting the login (#740)", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const accountId = await createLinkedAccount(`Reauth ${counter}`, "SF-R");
      await dbManager.runAsync(
        "UPDATE bank_live_connections SET sync_status = 'needs_reauth', last_error = 'SimpleFIN: Authentication required', external_connection_id = 'CON-1' WHERE account_id = ?",
        [accountId],
      );
      const page = await request(app).get("/api/live-connections");
      expect(page.text).to.include(`data-testid="connection-needs-reauth-${accountId}"`);

      respond = () => json(200, simplefinAccounts([{ id: "SF-R", name: "R" }]));
      const res = await request(app).post("/api/live-connections/simplefin/sync");

      expect(res.text).to.not.include('data-problem="reauth"');
      expect(res.text).to.not.include(`connection-needs-reauth-${accountId}`);
      const row = await connectionService.getByAccountId(accountId);
      expect(row.sync_status).to.equal("connected");
      expect(row.last_error).to.equal(null);
    });

    it("Sync now reaches SimpleFIN inside the window while a bank needs a re-login (#1048)", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const accountId = await createLinkedAccount(`Reauth Window ${counter}`, "SF-W");
      const justNow = new Date().toISOString().replace("T", " ").slice(0, 19);
      await dbManager.runAsync(
        "UPDATE bank_live_connections SET sync_status = 'needs_reauth', last_synced_at = ?, last_attempted_at = ? WHERE account_id = ?",
        [justNow, justNow, accountId],
      );
      let asked = 0;
      respond = () => (asked++, json(200, simplefinAccounts([{ id: "SF-W", name: "W" }])));

      const res = await request(app).post("/api/live-connections/simplefin/sync");

      expect(asked).to.be.at.least(1);
      expect(res.text).to.not.include("simplefin-sync-skipped");
      expect((await connectionService.getByAccountId(accountId)).sync_status).to.equal("connected");
    });

    describe("the request count beside Sync now (#2441)", function () {
      const countLine = (html) => html.match(/data-testid="simplefin-request-count"[^>]*>([^<]*)</)[1];

      it("counts each request the sync sent", async function () {
        await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
        await createLinkedAccount(`Count ${counter}`, "SF-C");
        respond = () => json(200, simplefinAccounts([{ id: "SF-C", name: "C" }]));

        const res = await request(app).post("/api/live-connections/simplefin/sync");

        expect(countLine(res.text)).to.equal(`fi-fore asked SimpleFIN ${fetchCalls.length} times in the last 24 hours. SimpleFIN expects 24 or fewer.`);
      });

      it("holds Sync now at the guard without asking SimpleFIN, and the page says why", async function () {
        await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
        await createLinkedAccount(`Held ${counter}`, "SF-HELD");
        const usage = container.get("simpleFinUsageService");
        for (let i = 0; i < 24; i++) await usage.record("sync", { status: 200, warned: false }, new Date(NOW.getTime() - 60 * 60 * 1000));

        const res = await request(app).post("/api/live-connections/simplefin/sync");

        expect(fetchCalls).to.have.length(0);
        expect(res.text).to.include('data-testid="simplefin-sync-held"');
        expect(res.text).to.match(/<button[^>]*data-testid="simplefin-sync-now"[^>]*\sdisabled/);
        expect(countLine(res.text)).to.include("Sync now opens in 23h.");
      });
    });

    describe("the bank's balance (#748)", function () {
      async function syncWith(accountId, balance, day = "2026-10-19") {
        const balanceDate = Date.parse(`${day}T10:00:00Z`) / 1000;
        await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
        const posted = Date.parse("2026-10-10T12:00:00Z") / 1000;
        respond = () =>
          json(200, simplefinAccounts([
            { id: "SF-BAL", name: "B", balance, "balance-date": balanceDate, transactions: [{ id: `BAL-${accountId}`, posted, amount: "-20.00", description: "Coffee" }] },
          ]));
        return request(app).post("/api/live-connections/simplefin/sync");
      }

      it("records the snapshot and shows the starting-balance check on the row", async function () {
        const accountId = await createLinkedAccount(`Balance ${counter}`, "SF-BAL");

        const res = await syncWith(accountId, "100.00");

        const rows = await dbManager.allAsync("SELECT balance_date, balance FROM bank_balance_snapshots WHERE account_id = ?", [accountId]);
        expect(rows).to.deep.equal([{ balance_date: "2026-10-19", balance: 100 }]);
        expect(res.text).to.include(`data-testid="balance-check-${accountId}"`);
        expect(res.text).to.include("Starting balance of $120.00 taken from your bank");
      });

      it("says Matches your bank on the next sync, and reports a gap with its direction", async function () {
        const accountId = await createLinkedAccount(`Balance Next ${counter}`, "SF-BAL");
        await syncWith(accountId, "100.00");
        await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-17 09:00:00', last_attempted_at = '2026-10-17 09:00:00'");

        const matched = await syncWith(accountId, "100.00", "2026-10-20");
        expect(matched.text).to.include("Matches your bank");

        await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-17 09:00:00', last_attempted_at = '2026-10-17 09:00:00'");
        const lower = await syncWith(accountId, "60.00", "2026-10-21");
        expect(lower.text).to.include("Bank balance is $40.00 lower than fi-fore&#39;s");
        expect(lower.text).to.include("a transaction may be missing or double-counted");
        const page = await request(app).get("/api/live-connections");
        expect(page.text).to.include("Bank balance is $40.00 lower than fi-fore&#39;s");
      });

      it("shows nothing for an account the bank sent no balance for", async function () {
        const accountId = await createLinkedAccount(`Balance None ${counter}`, "SF-BAL");

        const res = await syncWith(accountId, undefined);

        expect(res.text).to.not.include(`balance-check-${accountId}`);
      });
    });

    it("leaves the per-account sync route gone (one sync for all accounts)", async function () {
      const accountId = await createLinkedAccount(`Per Account ${counter}`, "ACT-SYNC");
      const res = await request(app).post(`/api/live-connections/${accountId}/sync`);
      expect(res.status).to.equal(404);
    });
  });

  describe("GET /api/live-connections/simplefin/accounts", function () {
    it("reopens mapping with the current links selected", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const linkedId = await createLinkedAccount(`Managed ${counter}`, "SF-1");
      respond = () => json(200, simplefinAccounts([{ id: "SF-1", name: "Anything" }]));

      const res = await request(app).get("/api/live-connections/simplefin/accounts");

      expect(res.status).to.equal(200);
      expect(res.text).to.include('data-testid="simplefin-map-row-SF-1"');
      expect(res.text).to.match(new RegExp(`<option value="${linkedId}"[^>]*selected[^>]*>`));
    });

    it("offers Cancel, which returns to the connected view without saving (#712)", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      await createLinkedAccount(`Cancel ${counter}`, "SF-1");
      respond = () => json(200, simplefinAccounts([{ id: "SF-1", name: "Anything" }]));

      const mapping = await request(app).get("/api/live-connections/simplefin/accounts");
      expect(mapping.text).to.include('data-testid="simplefin-mapping-cancel"');
      expect(mapping.text).to.include('hx-get="/api/live-connections/content"');

      const back = await request(app).get("/api/live-connections/content");
      expect(back.status).to.equal(200);
      expect(back.text).to.include("Manage accounts");
      expect(back.text).not.to.include("simplefin-mapping");
    });

    it("shows an error when SimpleFIN can't list the accounts", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      respond = () => json(403, "Forbidden");

      const res = await request(app).get("/api/live-connections/simplefin/accounts");

      expect(res.status).to.equal(502);
      expect(res.text).to.include("SimpleFIN access was revoked.");
    });
  });

  describe("POST /api/live-connections/:accountId/unlink", function () {
    it("removes only that account's link", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      const unlinked = await createLinkedAccount(`Unlink ${counter}`, "ACT-UNL");
      const kept = await createLinkedAccount(`Kept ${counter}`, "ACT-KEPT");

      const res = await request(app).post(`/api/live-connections/${unlinked}/unlink`);

      expect(res.status).to.equal(200);
      expect(res.text).not.to.include(`live-connection-row-${unlinked}`);
      expect(res.text).to.include(`live-connection-row-${kept}`);
      expect(await connectionService.getByAccountId(unlinked)).to.be.null;
      expect(await connectionService.getByAccountId(kept)).to.not.be.null;
    });

    it("returns a 400 for an invalid account id", async function () {
      const res = await request(app).post("/api/live-connections/not-a-number/unlink");
      expect(res.status).to.equal(400);
      expect(res.text).to.include("error");
    });

    it("replaces the per-row disconnect", async function () {
      const accountId = await createLinkedAccount(`Old Disconnect ${counter}`, "ACT-OLD");
      const res = await request(app).post(`/api/live-connections/${accountId}/disconnect`);
      expect(res.status).to.equal(404);
    });
  });

  describe("POST /api/live-connections/simplefin/disconnect", function () {
    it("deletes the Access URL and every SimpleFIN link, back to the token form", async function () {
      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      await createLinkedAccount(`Disconnect ${counter}`, "ACT-DISC");

      const res = await request(app).post("/api/live-connections/simplefin/disconnect");

      expect(res.status).to.equal(200);
      expect(await secretStore.get(SIMPLEFIN_SECRET_NAME)).to.equal(null);
      expect(await linkCount()).to.equal(0);
      expect(res.text).to.include('data-testid="empty-state"');
    });
  });

  describe("never exposes the setup token or Access URL", function () {
    let logged;
    const originals = {};

    beforeEach(function () {
      logged = [];
      for (const level of ["log", "info", "warn", "error", "debug"]) {
        originals[level] = console[level];
        console[level] = (...args) => logged.push(args.map((a) => (typeof a === "string" ? a : util.inspect(a, { depth: 5 }))).join(" "));
      }
    });

    afterEach(function () {
      Object.assign(console, originals);
    });

    it("in any rendered response or log, across success and failure", async function () {
      const linkedId = await createAccount(`Leak ${counter}`);
      const bodies = [];
      const connect = async () =>
        bodies.push((await request(app).post("/api/live-connections/simplefin/connect").type("form").send({ setup_token: SETUP_TOKEN })).text);

      respond = simplefinServer([{ id: "SF-1", name: "Leak" }]);
      await connect();
      for (const failure of [
        () => json(403, ACCESS_URL),
        () => json(500, ACCESS_URL),
        () => json(200, `not an access url ${CLAIM_URL}`),
        () => {
          throw new TypeError(`connect ECONNREFUSED ${CLAIM_URL}`);
        },
      ]) {
        respond = failure;
        await connect();
        bodies.push(
          (await request(app).post("/api/live-connections/simplefin/connect").type("form")
            .send({ setup_token: SETUP_TOKEN, surface: "import" })).text,
        );
      }

      await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
      for (const failure of [
        () => json(403, ACCESS_URL),
        () => {
          throw new TypeError(`ECONNREFUSED ${ACCESS_URL}`);
        },
      ]) {
        respond = failure;
        bodies.push((await request(app).get("/api/live-connections/simplefin/accounts")).text);
        bodies.push(
          (await request(app).post("/api/live-connections/simplefin/link").type("form")
            .send(`external_id=SF-1&account_id=${linkedId}`)).text,
        );
        bodies.push((await request(app).post("/api/live-connections/simplefin/sync")).text);
        bodies.push((await request(app).get("/api/live-connections")).text);
        bodies.push((await request(app).get("/api/live-connections?manage=accounts")).text);
      }

      const everything = [...bodies, ...logged].join("\n");
      expect(bodies.join("")).to.include("simplefin-map-row-SF-1");
      for (const secret of [
        SETUP_TOKEN,
        CLAIM_URL,
        "route-claim-secret",
        "routepass",
        "routeuser",
        Buffer.from("routeuser:routepass").toString("base64"),
      ]) {
        expect(everything).not.to.contain(secret);
      }
    });

    it("in the page and unlink logs when an error quotes the Access URL (#2635)", async function () {
      const linkedId = await createLinkedAccount(`Log ${counter}`, "ACT-LOG");
      const saved = { getAll: connectionService.getAll, deleteConnection: connectionService.deleteConnection };
      const leak = async () => { throw new Error(`failed at ${ACCESS_URL}`); };
      connectionService.getAll = leak;
      connectionService.deleteConnection = leak;
      try {
        expect((await request(app).get("/api/live-connections")).status).to.equal(500);
        expect((await request(app).post(`/api/live-connections/${linkedId}/unlink`)).status).to.equal(500);
      } finally {
        Object.assign(connectionService, saved);
      }

      expect(logged.join("\n")).to.include("Unlink live connection error:");
      expect(logged.join("\n")).not.to.contain("routepass");
    });
  });
});
