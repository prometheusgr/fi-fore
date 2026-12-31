const { expect } = require("chai");
const nodeCrypto = require("crypto");
const util = require("util");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { HouseholdSecretRepository } = require("../dist/repositories/HouseholdSecretRepository");
const { SecretStore, AesGcmSecretCipher, SecretStorageUnavailableError } = require("../dist/services/SecretStore");
const {
  SimpleFinSyncService,
  SIMPLEFIN_SECRET_NAME,
  SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS,
  SIMPLEFIN_RESYNC_OVERLAP_DAYS,
  SIMPLEFIN_AUTO_SYNC_AFTER_HOURS,
  SIMPLEFIN_BACKFILL_REQUESTS_PER_SYNC,
  SIMPLEFIN_HISTORY_END_EMPTY_WINDOWS,
  guessAccountType,
} = require("../dist/services/SimpleFinSyncService");
const { MAX_REQUEST_DAYS } = require("../dist/adapters/SimpleFinClient");
const { CheckInService } = require("../dist/services/CheckInService");
const { toDbTimestamp } = require("../dist/utils/dateUtils");
const { pinTimezone } = require("./helpers/pinTimezone");

const ACCESS_URL = "https://user123:pass456@bridge.simplefin.org/simplefin";
const SETUP_TOKEN = Buffer.from("https://bridge.simplefin.org/simplefin/claim/demo").toString("base64");
const NOW = new Date("2026-10-19T15:00:00Z");
const at = (iso) => Date.parse(iso) / 1000;
const dayOf = (seconds) => new Date(Number(seconds) * 1000).toISOString().slice(0, 10);
// The furthest a first sync reaches: SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS chunks ending at NOW's day (inclusive).
const FIRST_SYNC_START = "2026-04-23";

function json(status, body) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

describe("SimpleFinSyncService", function () {
  pinTimezone("UTC");
  let dbManager;
  let container;
  let connections;
  let transactions;
  let accounts;
  let secretStore;
  let fetchCalls;
  let respond;
  let service;
  let balanceService;
  let holdingRepository;
  let usage;
  let checkingId;
  let cardId;
  let manualId;

  const fetchStub = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), init });
    return respond(String(url), init);
  };

  function accountSet({ errlist = [], errors, checking = [], card = [] } = {}) {
    return {
      errlist,
      ...(errors ? { errors } : {}),
      connections: [],
      accounts: [
        { id: "ACT-CHK", name: "Checking", currency: "USD", balance: "100", transactions: checking },
        { id: "ACT-CC", name: "Card", currency: "USD", balance: "-50", transactions: card },
      ],
    };
  }

  // Answers each chunk with only the rows posted inside its [start-date, end-date), as Bridge does.
  function inRange(url, list) {
    const params = new URL(url).searchParams;
    const start = Number(params.get("start-date"));
    const end = Number(params.get("end-date"));
    return list.filter((t) => t.posted >= start && t.posted < end);
  }

  function txn(id, isoDay, amount, description) {
    return { id, posted: at(`${isoDay}T12:00:00Z`), amount, description };
  }

  async function rows(account) {
    return dbManager.allAsync(
      "SELECT date, description, amount, external_id FROM transactions WHERE account_id = (SELECT id FROM accounts WHERE name = ?) ORDER BY date, external_id",
      [account],
    );
  }

  async function connectionOf(accountId) {
    return connections.getByAccountId(accountId);
  }

  // A row the household imported from a CSV: no bank id.
  const csvRow = (name, date, description = "COFFEE", amount = -12.34) =>
    dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, 'X')",
      [date, name, description, amount],
    );
  const pastSyncWindow = () =>
    dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("simplefin-sync"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    connections = container.get("bankLiveConnectionService");
    transactions = container.get("transactionService");
    accounts = container.get("accountRepository");
    balanceService = container.get("bankBalanceService");
    holdingRepository = container.get("investmentHoldingRepository");
    usage = container.get("simpleFinUsageService");
    secretStore = new SecretStore(new HouseholdSecretRepository(dbManager), new AesGcmSecretCipher(nodeCrypto.randomBytes(32).toString("hex")));
  });

  after(async function () {
    await dbManager.close();
  });

  let accountCounter = 0;
  beforeEach(async function () {
    fetchCalls = [];
    respond = () => json(200, accountSet());
    accountCounter++;
    checkingId = await accounts.createAccount(`Checking ${accountCounter}`, "cash");
    cardId = await accounts.createAccount(`Card ${accountCounter}`, "credit");
    manualId = await accounts.createAccount(`Manual ${accountCounter}`, "cash");
    await dbManager.runAsync("DELETE FROM bank_live_connections");
    await dbManager.runAsync("DELETE FROM simplefin_requests");
    await connections.createConnection(checkingId, "simplefin", "ACT-CHK");
    await connections.createConnection(cardId, "simplefin", "ACT-CC");
    await connections.createConnection(manualId, "other-provider", "OTHER-1");
    await secretStore.set(SIMPLEFIN_SECRET_NAME, ACCESS_URL);
    service = new SimpleFinSyncService(connections, transactions, secretStore, fetchStub, () => NOW, balanceService, holdingRepository, usage);
  });

  it("bounds a first sync to 4 requests and re-fetches a month on later syncs", function () {
    expect(SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS).to.equal(4);
    expect(SIMPLEFIN_RESYNC_OVERLAP_DAYS).to.equal(30);
  });

  describe("connect", function () {
    it("starts a new token's request count from zero: the old token's count and warning were its own (#2441)", async function () {
      await usage.record("sync", { status: 200, warned: true }, NOW);
      respond = () => json(200, ACCESS_URL);

      await service.connect(SETUP_TOKEN);

      expect(await usage.getUsage(NOW)).to.include({ count: 0, hold: null });
    });

    it("keeps the count when the claim fails, since the old token is still the one in use", async function () {
      await usage.record("sync", { status: 200, warned: false }, NOW);
      respond = () => json(403, "");

      await service.connect(SETUP_TOKEN).catch(() => undefined);

      expect((await usage.getUsage(NOW)).count).to.equal(1);
    });

    it("claims the setup token and saves the Access URL as the household secret", async function () {
      await secretStore.delete(SIMPLEFIN_SECRET_NAME);
      respond = () => json(200, ACCESS_URL);

      await service.connect(SETUP_TOKEN);

      expect(fetchCalls).to.have.length(1);
      expect(fetchCalls[0].init.method).to.equal("POST");
      expect(await secretStore.get(SIMPLEFIN_SECRET_NAME)).to.equal(ACCESS_URL);
    });

    it("refuses before claiming when the secret can't be stored, so the one-use token isn't spent", async function () {
      const noKey = new SecretStore(new HouseholdSecretRepository(dbManager), new AesGcmSecretCipher(undefined));
      const unstorable = new SimpleFinSyncService(connections, transactions, noKey, fetchStub, () => NOW, balanceService, holdingRepository, usage);

      let err;
      try {
        await unstorable.connect(SETUP_TOKEN);
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(SecretStorageUnavailableError);
      expect(fetchCalls).to.have.length(0);
    });
  });

  describe("sync", function () {
    it("leaves a closed account out of the sync, its link kept, and syncs the rest (#1888)", async function () {
      await dbManager.runAsync("UPDATE accounts SET closed_on = '2026-10-01' WHERE id = ?", [checkingId]);
      respond = (url) =>
        json(200, accountSet({ checking: inRange(url, [txn("C1", "2026-10-10", "-4.00", "After close")]), card: inRange(url, [txn("V1", "2026-10-10", "-9.00", "Coffee")]) }));

      const result = await service.sync();

      expect(result.accounts.map((a) => a.accountId)).to.deep.equal([cardId]);
      expect(await rows(`Checking ${accountCounter}`)).to.deep.equal([]);
      expect((await rows(`Card ${accountCounter}`)).map((r) => r.description)).to.deep.equal(["Coffee"]);
      expect(await connectionOf(checkingId)).to.exist;
      await dbManager.runAsync("UPDATE accounts SET closed_on = NULL WHERE id = ?", [checkingId]);
    });

    it("fetches a new account with no stored rows as far back as a first sync reaches, every account at once in 45-day chunks", async function () {
      await service.sync();

      expect(fetchCalls).to.have.length(SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS);
      const ranges = fetchCalls.map((c) => new URL(c.url).searchParams);
      expect(dayOf(ranges[0].get("start-date"))).to.equal(FIRST_SYNC_START);
      expect(dayOf(ranges[ranges.length - 1].get("end-date"))).to.equal("2026-10-20");
      for (const r of ranges) {
        expect(Number(r.get("end-date")) - Number(r.get("start-date"))).to.equal(MAX_REQUEST_DAYS * 86400);
        expect(r.get("account")).to.equal(null);
      }
    });

    it("imports every row of a new account's history, across all the chunks", async function () {
      const history = [
        txn("H1", "2026-04-30", "-1.00", "Oldest"),
        txn("H2", "2026-05-10", "-2.00", "Older"),
        txn("H3", "2026-07-10", "-3.00", "Old"),
        txn("H4", "2026-10-10", "-4.00", "Recent"),
      ];
      respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));

      await service.sync();

      expect((await rows(`Checking ${accountCounter}`)).map((r) => r.external_id)).to.deep.equal(["H1", "H2", "H3", "H4"]);
    });

    it("fetches from the day after the newest CSV row, rather than stopping at 90 days (#2173)", async function () {
      await csvRow(`Checking ${accountCounter}`, "2026-04-30", "CSV");
      await csvRow(`Card ${accountCounter}`, "2026-04-30", "CSV");
      const history = [txn("C0", "2026-04-30", "-1.00", "Before"), txn("C1", "2026-05-02", "-2.00", "After")];
      respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));

      const result = await service.sync();

      expect(dayOf(new URL(fetchCalls[0].url).searchParams.get("start-date"))).to.equal("2026-05-01");
      expect(fetchCalls).to.have.length(4);
      expect((await rows(`Checking ${accountCounter}`)).map((r) => r.external_id)).to.deep.equal([null, "C1"]);
      expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ status: "connected" });
    });

    it("leaves older history to the daily backfill instead of a one-time notice (#1146)", async function () {
      const history = [txn("OLD", "2026-05-01", "-1.00", "Oldest chunk"), txn("NEW", "2026-10-01", "-2.00", "Recent")];
      respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));

      const result = await service.sync();

      const checking = result.accounts.find((a) => a.accountId === checkingId);
      expect(checking).to.include({ status: "connected", imported: 2 });
      expect(checking.error).to.equal(undefined);
      expect(await connectionOf(checkingId)).to.include({ sync_status: "connected", last_error: null, history_backfilled_to: FIRST_SYNC_START });
    });

    it("doesn't re-fetch full history on a second sync: it starts a month before the last success", async function () {
      await service.sync();
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");
      fetchCalls = [];

      await service.sync();

      expect(dayOf(new URL(fetchCalls[0].url).searchParams.get("start-date"))).to.equal("2026-09-18");
      expect(dayOf(new URL(fetchCalls[0].url).searchParams.get("end-date"))).to.equal("2026-10-20");
    });

    it("keeps the first sync's backfill to a bounded number of check-in month reconciliations (#521)", async function () {
      await dbManager.runAsync("DELETE FROM transactions");
      const history = [];
      for (let day = Date.parse(`${FIRST_SYNC_START}T00:00:00Z`); day < NOW.getTime(); day += 7 * 86400 * 1000) {
        history.push(txn(`W${day}`, new Date(day).toISOString().slice(0, 10), "-1.00", "Weekly"));
      }
      respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
      await service.sync();
      const useCase = container.get("getMonthlyReconciliationUseCase");
      const months = [];
      const counting = { execute: (month) => (months.push(month), useCase.execute(month)) };

      const checkIn = await new CheckInService(container.get("checkInRepository"), counting).getCheckIn();

      expect(months).to.have.length(7);
      expect(checkIn.newCount).to.equal(history.length);
    });

    describe("history backfill (#1146)", function () {
      const pastWindow = () =>
        dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");
      const backfillCalls = () => fetchCalls.slice(1).map((c) => new URL(c.url).searchParams);
      // One row a week from `from` to NOW: a bank that keeps that much history.
      const deepHistory = (from) => {
        const list = [];
        for (let day = Date.parse(`${from}T00:00:00Z`); day < NOW.getTime(); day += 7 * 86400 * 1000) {
          list.push(txn(`D${day}`, new Date(day).toISOString().slice(0, 10), "-1.00", "Weekly"));
        }
        return list;
      };

      it("keeps a day of syncs under Bridge's 24 requests a day and ends history after 2 empty windows (#2433)", function () {
        const syncsPerDay = Math.ceil(24 / SIMPLEFIN_AUTO_SYNC_AFTER_HOURS);
        expect(syncsPerDay * (1 + SIMPLEFIN_BACKFILL_REQUESTS_PER_SYNC)).to.be.at.most(24);
        expect(SIMPLEFIN_HISTORY_END_EMPTY_WINDOWS).to.equal(2);
      });

      it("spends at most the budget on 45-day windows, each next older one first", async function () {
        const history = deepHistory("2024-01-01");
        respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
        await service.sync();
        await pastWindow();
        fetchCalls = [];

        await service.sync();

        const windows = backfillCalls().map((p) => [dayOf(p.get("start-date")), dayOf(p.get("end-date"))]);
        expect(windows).to.deep.equal([
          ["2026-03-09", FIRST_SYNC_START],
          ["2026-01-23", "2026-03-09"],
          ["2025-12-09", "2026-01-23"],
          ["2025-10-25", "2025-12-09"],
        ]);
        expect(fetchCalls).to.have.length(1 + SIMPLEFIN_BACKFILL_REQUESTS_PER_SYNC);
        expect(await connectionOf(checkingId)).to.include({ history_backfilled_to: "2025-10-25", history_complete: 0 });
      });

      it("makes no backfill request on the first sync, which already spends its requests", async function () {
        await service.sync();

        expect(fetchCalls).to.have.length(SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS);
      });

      it("imports backfilled rows as history: out of Needs Review, last reconciled unmoved", async function () {
        const history = [txn("NEW", "2026-10-01", "-2.00", "Recent"), txn("OLDER", "2026-04-01", "-3.00", "Backfilled")];
        respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
        await service.sync();
        await pastWindow();
        const before = await container.get("checkInService").getCheckIn();

        const result = await service.sync();

        const stored = await dbManager.allAsync(
          "SELECT external_id, is_history FROM transactions WHERE account_id = (SELECT id FROM accounts WHERE name = ?) ORDER BY date",
          [`Checking ${accountCounter}`],
        );
        expect(stored).to.deep.equal([
          { external_id: "OLDER", is_history: 1 },
          { external_id: "NEW", is_history: 0 },
        ]);
        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ backfilled: 1 });
        const month = await container.get("getMonthlyReconciliationUseCase").execute("2026-04");
        expect(month.unmatched_transactions.map((t) => t.description)).not.to.include("Backfilled");
        expect((await container.get("checkInService").getCheckIn()).lastReconciledAt).to.equal(before.lastReconciledAt);
      });

      it("counts a backfilled row it can't read as invalid, never drops it unseen (#198)", async function () {
        const history = [txn("NEW", "2026-10-01", "-2.00", "Recent"), txn("OLD-OK", "2026-04-01", "-3.00", "Old"), txn("OLD-BAD", "2026-04-02", "abc", "Unreadable")];
        respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
        await service.sync();
        await pastWindow();

        const result = await service.sync();

        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ backfilled: 1, invalid: 1 });
      });

      it("marks the account history-complete after 2 empty windows, and stops asking", async function () {
        const history = [txn("NEW", "2026-10-01", "-2.00", "Recent"), txn("LAST", "2026-03-20", "-3.00", "Oldest the bank has")];
        respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
        await service.sync();
        await pastWindow();
        fetchCalls = [];

        await service.sync();

        expect(backfillCalls()).to.have.length(3);
        expect(await connectionOf(checkingId)).to.include({ history_complete: 1, history_backfilled_to: "2025-12-09" });

        await pastWindow();
        fetchCalls = [];
        await service.sync();
        expect(fetchCalls).to.have.length(1);
      });

      it("counts an empty window between two with rows as a quiet stretch, not the end", async function () {
        const history = [
          txn("NEW", "2026-10-01", "-2.00", "Recent"),
          txn("GAP", "2026-02-01", "-3.00", "After a quiet stretch"),
          txn("OLDEST", "2025-11-01", "-4.00", "After another"),
        ];
        respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
        await service.sync();
        await pastWindow();

        await service.sync();

        expect((await rows(`Checking ${accountCounter}`)).map((r) => r.external_id)).to.include.members(["GAP", "OLDEST"]);
        expect(await connectionOf(checkingId)).to.include({ history_complete: 0, history_empty_windows: 0 });
      });

      it("doesn't double a row the bank returns again", async function () {
        const edge = txn("EDGE", "2026-04-22", "-3.00", "Just past the first sync");
        respond = () => json(200, accountSet({ checking: [txn("NEW", "2026-10-01", "-2.00", "Recent"), edge] }));
        await service.sync();
        await pastWindow();

        await service.sync();

        expect((await rows(`Checking ${accountCounter}`)).filter((r) => r.external_id === "EDGE")).to.have.length(1);
      });

      it("never backfills below a CSV the household imported before linking (#2173)", async function () {
        await csvRow(`Card ${accountCounter}`, "2026-09-14", "CSV");
        respond = (url) => json(200, accountSet({ card: inRange(url, deepHistory("2024-01-01")) }));
        await service.sync();
        await pastWindow();

        await service.sync();

        const synced = (await rows(`Card ${accountCounter}`)).filter((r) => r.external_id);
        expect(synced.length).to.be.greaterThan(0);
        expect(synced.every((r) => r.date > "2026-09-14")).to.equal(true);
      });

      it("stops at a CSV the user imported below the synced rows, and calls the account complete", async function () {
        const account = `Checking ${accountCounter}`;
        respond = (url) => json(200, accountSet({ checking: inRange(url, deepHistory("2024-01-01")) }));
        await service.sync();
        await transactions.importTransactions(
          ["Date,Description,Amount,Account,Category", `2026-03-01,CSV ROW,-9,${account},Groceries`].join("\n"),
        );
        await pastWindow();
        fetchCalls = [];

        await service.sync();

        expect(backfillCalls()).to.have.length(2);
        const synced = (await rows(account)).filter((r) => r.external_id && r.date < FIRST_SYNC_START);
        expect(synced.length).to.be.greaterThan(0);
        expect(synced.every((r) => r.date > "2026-03-01")).to.equal(true);
        expect(await connectionOf(checkingId)).to.include({ history_complete: 1 });
      });

      it("keeps the day's sync when a backfill request fails", async function () {
        await service.sync();
        await pastWindow();
        let calls = 0;
        respond = () => (++calls === 1 ? json(200, accountSet({ checking: [txn("N", "2026-10-15", "-1.00", "Today")] })) : json(500, "down"));

        const result = await service.sync();

        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ status: "connected", imported: 1 });
        expect(await connectionOf(checkingId)).to.include({ history_backfilled_to: FIRST_SYNC_START, sync_status: "connected" });
      });
    });

    describe("where bank history starts, worked out at each sync (#2173)", function () {
      const madeThenPosted = (id, made, posted, amount, description) => ({ ...txn(id, posted, amount, description), transacted_at: at(`${made}T12:00:00Z`) });

      it("holds a bank row posted on or before the newest CSV row: fi-fore already has that day", async function () {
        const name = `Checking ${accountCounter}`;
        await csvRow(name, "2026-10-01");
        respond = () => json(200, accountSet({ checking: [txn("S1", "2026-10-01", "-12.34", "COFFEE"), txn("S2", "2026-10-02", "-1.00", "NEW")] }));

        const result = await service.sync();

        expect(await rows(name)).to.deep.equal([
          { date: "2026-10-01", description: "COFFEE", amount: -12.34, external_id: null },
          { date: "2026-10-02", description: "NEW", amount: -1, external_id: "S2" },
        ]);
        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1, duplicates: 0, matchedCsv: 0 });
      });

      it("skips a purchase made before the last CSV row and posted after it, when the CSV holds it (#747)", async function () {
        const name = `Checking ${accountCounter}`;
        await csvRow(name, "2026-10-01");
        await csvRow(name, "2026-10-05", "LAST CSV ROW", -3);
        respond = () =>
          json(200, accountSet({
            checking: [
              madeThenPosted("S1", "2026-10-01", "2026-10-07", "-12.34", "COFFEE"),
              madeThenPosted("S2", "2026-10-03", "2026-10-07", "-1.00", "NOT IN THE CSV"),
            ],
          }));

        const result = await service.sync();

        expect(await rows(name)).to.deep.equal([
          { date: "2026-10-01", description: "COFFEE", amount: -12.34, external_id: null },
          { date: "2026-10-03", description: "NOT IN THE CSV", amount: -1, external_id: "S2" },
          { date: "2026-10-05", description: "LAST CSV ROW", amount: -3, external_id: null },
        ]);
        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1, duplicates: 1 });
      });

      it("imports the second of two identical late-posting purchases when the CSV holds only one", async function () {
        const name = `Checking ${accountCounter}`;
        await csvRow(name, "2026-10-01", "COKE", -2);
        await csvRow(name, "2026-10-05", "LAST CSV ROW", -3);
        respond = () =>
          json(200, accountSet({
            checking: [
              madeThenPosted("S1", "2026-10-01", "2026-10-07", "-2.00", "COKE"),
              madeThenPosted("S2", "2026-10-01", "2026-10-07", "-2.00", "COKE"),
            ],
          }));

        const result = await service.sync();

        expect((await rows(name)).map((r) => r.external_id)).to.deep.equal([null, "S2", null]);
        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1 });
      });

      it("pairs a late-posting purchase only with a CSV row on the same account and day", async function () {
        const checking = `Checking ${accountCounter}`;
        const other = `Other ${accountCounter}`;
        await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, 'cash')", [other]);
        await csvRow(other, "2026-10-01");
        await csvRow(checking, "2026-10-02");
        await csvRow(checking, "2026-10-05", "LAST CSV ROW", -3);
        respond = () => json(200, accountSet({ checking: [madeThenPosted("S1", "2026-10-01", "2026-10-07", "-12.34", "COFFEE")] }));

        const result = await service.sync();

        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1 });
      });

      it("derives the boundary from the rows stored now, not at link time: a CSV imported later moves it", async function () {
        const name = `Checking ${accountCounter}`;
        await service.sync();
        await csvRow(name, "2026-10-16", "CSV THROUGH THE 16TH");
        respond = () => json(200, accountSet({ checking: [txn("S1", "2026-10-15", "-1.00", "IN THE CSV'S DAYS"), txn("S2", "2026-10-17", "-2.00", "AFTER")] }));
        await pastSyncWindow();

        const second = await service.sync();

        expect((await rows(name)).map((r) => r.external_id)).to.deep.equal([null, "S2"]);
        expect(second.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1 });
      });

      it("adds no duplicate on the next sync when an older CSV is imported after linking", async function () {
        const name = `Checking ${accountCounter}`;
        const bank = [txn("S1", "2026-10-01", "-5.00", "BANK ONE"), txn("S2", "2026-10-10", "-6.00", "BANK TWO")];
        respond = (url) => json(200, accountSet({ checking: inRange(url, bank) }));
        await service.sync();
        await transactions.importTransactions(
          ["Date,Description,Amount,Account,Category", `2026-09-20,OLD CSV,-9,${name},Groceries`, `2026-10-01,Bank One In Csv,-5,${name},Groceries`].join("\n"),
        );
        bank.push(txn("S3", "2026-10-15", "-7.00", "BANK THREE"));
        await pastSyncWindow();

        const second = await service.sync();

        expect((await rows(name)).filter((r) => r.external_id).map((r) => r.external_id)).to.deep.equal(["S1", "S2", "S3"]);
        expect(await rows(name)).to.have.length(5);
        expect(second.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1 });
      });

      it("keeps syncing past a row the household adds by hand after linking: no gap", async function () {
        const name = `Checking ${accountCounter}`;
        const bank = [txn("S1", "2026-10-01", "-5.00", "BANK ONE")];
        respond = (url) => json(200, accountSet({ checking: inRange(url, bank) }));
        await service.sync();
        await csvRow(name, "2026-10-18", "CASH I NOTED");
        await dbManager.runAsync("UPDATE transactions SET created_at = datetime(created_at, '+1 hour') WHERE description = 'CASH I NOTED'");
        bank.push(txn("S2", "2026-10-12", "-6.00", "BANK TWO"));
        await pastSyncWindow();

        const second = await service.sync();

        expect((await rows(name)).map((r) => r.external_id)).to.deep.equal(["S1", "S2", null]);
        expect(second.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1 });
      });

      it("still reports a new bank row matching a row added by hand, for the household to check (#747)", async function () {
        const name = `Checking ${accountCounter}`;
        respond = () => json(200, accountSet({ checking: [txn("S1", "2026-10-01", "-5.00", "BANK ONE")] }));
        await service.sync();
        await csvRow(name, "2026-10-12", "COFFEE", -12.34);
        await dbManager.runAsync("UPDATE transactions SET created_at = datetime(created_at, '+1 hour') WHERE external_id IS NULL AND account_id = ?", [checkingId]);
        respond = () => json(200, accountSet({ checking: [txn("S1", "2026-10-01", "-5.00", "BANK ONE"), txn("S2", "2026-10-12", "-12.34", "COFFEE")] }));
        await pastSyncWindow();

        const second = await service.sync();

        expect(second.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1, matchedCsv: 1 });
      });
    });

    it("starts the day after the earliest account's newest CSV row when every one is inside the window", async function () {
      await csvRow(`Checking ${accountCounter}`, "2026-09-30", "CSV");
      await csvRow(`Card ${accountCounter}`, "2026-09-14", "CSV");
      await service.sync();

      expect(fetchCalls).to.have.length(1);
      const params = new URL(fetchCalls[0].url).searchParams;
      expect(new Date(Number(params.get("start-date")) * 1000).toISOString()).to.equal("2026-09-15T00:00:00.000Z");
    });

    it("imports each account's transactions into its own fi-fore account and marks it connected", async function () {
      respond = () =>
        json(200, accountSet({
          checking: [txn("C1", "2026-10-01", "1500.00", "PAYROLL"), txn("C2", "2026-10-02", "-12.34", "COFFEE")],
          card: [txn("K1", "2026-10-03", "-45.00", "GROCERY")],
        }));

      const result = await service.sync();

      expect(await rows(`Checking ${accountCounter}`)).to.deep.equal([
        { date: "2026-10-01", description: "PAYROLL", amount: 1500, external_id: "C1" },
        { date: "2026-10-02", description: "COFFEE", amount: -12.34, external_id: "C2" },
      ]);
      expect(await rows(`Card ${accountCounter}`)).to.deep.equal([
        { date: "2026-10-03", description: "GROCERY", amount: -45, external_id: "K1" },
      ]);
      for (const id of [checkingId, cardId]) {
        const c = await connectionOf(id);
        expect(c.sync_status).to.equal("connected");
        expect(c.last_error).to.equal(null);
        expect(c.last_synced_at).to.equal("2026-10-19 15:00:00");
      }
      expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 2, status: "connected" });
    });

    it("drops rows the CSV already covers silently, not as duplicates", async function () {
      await csvRow(`Card ${accountCounter}`, "2026-09-14", "CSV");
      respond = () =>
        json(200, accountSet({ card: [txn("OLD", "2026-09-14", "-1.00", "ON THE LAST CSV DAY"), txn("NEW", "2026-09-15", "-2.00", "AFTER IT")] }));

      const result = await service.sync();

      expect((await rows(`Card ${accountCounter}`)).map((r) => r.external_id)).to.deep.equal([null, "NEW"]);
      expect(result.accounts.find((a) => a.accountId === cardId)).to.include({ imported: 1, duplicates: 0 });
    });

    it("imports a row made before the last CSV row but posted after it, dated when it was made (#584)", async function () {
      await csvRow(`Card ${accountCounter}`, "2026-09-14", "CSV");
      const late = { ...txn("LATE", "2026-09-16", "-3.00", "MADE BEFORE THE LAST CSV ROW"), transacted_at: at("2026-09-13T12:00:00Z") };
      respond = () => json(200, accountSet({ card: [late] }));

      await service.sync();

      expect(await rows(`Card ${accountCounter}`)).to.deep.equal([
        { date: "2026-09-13", description: "MADE BEFORE THE LAST CSV ROW", amount: -3, external_id: "LATE" },
        { date: "2026-09-14", description: "CSV", amount: -12.34, external_id: null },
      ]);
    });

    it("is idempotent: a second sync over the same window imports nothing new", async function () {
      respond = () => json(200, accountSet({ checking: [txn("C1", "2026-10-01", "-5.00", "X")] }));
      await service.sync();
      // Past the sync window, so the second sync really runs instead of being skipped (#743).
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");
      const second = await service.sync();

      expect(await rows(`Checking ${accountCounter}`)).to.have.length(1);
      expect(second.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 0, status: "connected" });
    });

    it("doesn't re-add or double the days a CSV took further back (#1113)", async function () {
      const account = `Checking ${accountCounter}`;
      respond = (url) => json(200, accountSet({ checking: inRange(url, [txn("C1", "2026-10-01", "-5.00", "X")]) }));
      await service.sync();
      await transactions.importTransactions(
        ["Date,Description,Amount,Account,Category", `2026-03-02,OLD RENT,-900,${account},Housing`].join("\n"),
      );
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");

      await service.sync();

      expect(await rows(account)).to.deep.equal([
        { date: "2026-03-02", description: "OLD RENT", amount: -900, external_id: null },
        { date: "2026-10-01", description: "X", amount: -5, external_id: "C1" },
      ]);
    });

    it("files a description with a rule under the rule's category and counts it (#537)", async function () {
      const categories = container.get("categoryService");
      const name = `Groceries ${accountCounter}`;
      await categories.createCategory(name, null, 0);
      const category = (await categories.getAllCategories()).find((c) => c.name === name);
      const rule = await container.get("categoryRuleService").addRule(`VONS ${accountCounter}`, category.id);
      respond = () =>
        json(200, accountSet({
          checking: [txn("C1", "2026-10-01", "-41.20", `VONS ${accountCounter}`), txn("C2", "2026-10-02", "-3.00", "COFFEE")],
        }));

      try {
        const result = await service.sync();

        const stored = await dbManager.allAsync(
          "SELECT description, category, original_category, category_source FROM transactions WHERE account_id = (SELECT id FROM accounts WHERE name = ?) ORDER BY external_id",
          [`Checking ${accountCounter}`],
        );
        expect(stored).to.deep.equal([
          { description: `VONS ${accountCounter}`, category: name, original_category: "Uncategorized", category_source: "rule" },
          { description: "COFFEE", category: "Uncategorized", original_category: "Uncategorized", category_source: "bank" },
        ]);
        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 2, categorized: 1 });
        // The rule filed one row under a category (it has no bucket, which doesn't matter); only COFFEE still needs one (#756/#893).
        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({
          uncategorized: 1,
          importedFrom: "2026-10-01",
          importedTo: "2026-10-02",
        });
      } finally {
        await container.get("categoryRuleService").removeRule(rule.id);
      }
    });

    it("files a row with no category under its account's default and counts it (#2686)", async function () {
      const categories = container.get("categoryService");
      const name = `Retirement ${accountCounter}`;
      await categories.createCategory(name, null, 0);
      const category = (await categories.getAllCategories()).find((c) => c.name === name);
      await container.get("accountService").setImportSettings(checkingId, { defaultCategoryId: category.id });
      respond = () => json(200, accountSet({ checking: [txn("C1", "2026-10-01", "500.00", "DEFERRAL")] }));

      try {
        const result = await service.sync();

        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1, filedByAccountDefault: 1, uncategorized: 0 });
      } finally {
        await container.get("accountService").setImportSettings(checkingId, { defaultCategoryId: null });
      }
    });

    it("leaves other providers' connections alone", async function () {
      respond = () => json(403, "Forbidden");
      await service.sync();
      expect((await connectionOf(manualId)).sync_status).to.equal("disconnected");
    });

    const wholeRequestFailures = [
      ["a revoked token (403)", () => json(403, "Forbidden"), "SimpleFIN access was revoked. Disconnect and connect a new token."],
      ["an unpaid subscription (402)", () => json(402, "Payment Required"), "Your SimpleFIN subscription needs renewing."],
      [
        "a network failure",
        () => {
          throw new TypeError("fetch failed");
        },
        "Couldn't reach SimpleFIN. Try again later.",
      ],
    ];
    for (const [label, failure, message] of wholeRequestFailures) {
      it(`sets every SimpleFIN connection to error on ${label}`, async function () {
        respond = failure;
        await service.sync();
        for (const id of [checkingId, cardId]) {
          const c = await connectionOf(id);
          expect(c.sync_status).to.equal("error");
          expect(c.last_error).to.equal(message);
        }
      });
    }

    it("sets only the named account to error for an account's errlist entry", async function () {
      respond = () =>
        json(200, accountSet({
          errlist: [{ code: "act.auth", msg: "Card needs re-authentication at the bank.", account_id: "ACT-CC" }],
          checking: [txn("C1", "2026-10-01", "-5.00", "X")],
        }));

      await service.sync();

      expect(await connectionOf(cardId)).to.include({ sync_status: "error", last_error: "SimpleFIN: Card needs re-authentication at the bank." });
      expect(await connectionOf(checkingId)).to.include({ sync_status: "connected", last_error: null });
      expect(await rows(`Checking ${accountCounter}`)).to.have.length(1);
    });

    describe("pending charges (#742)", function () {
      const pendingTxn = (id, isoDay) => ({ ...txn(id, isoDay, "-4.00", "PENDING COFFEE"), pending: true, transacted_at: at(`${isoDay}T09:00:00Z`) });

      it("reports pending counts per account without importing them or touching sync status", async function () {
        respond = (url) =>
          json(200, accountSet({
            checking: inRange(url, [txn("C1", "2026-10-15", "-5.00", "POSTED"), pendingTxn("P1", "2026-10-17"), pendingTxn("P2", "2026-10-18")]),
            card: inRange(url, [pendingTxn("P3", "2026-10-18")]),
          }));

        const result = await service.sync();

        const checking = result.accounts.find((a) => a.accountId === checkingId);
        expect(checking).to.include({ imported: 1, status: "connected", pendingCount: 2, pendingStale: false });
        expect(result.accounts.find((a) => a.accountId === cardId)).to.include({ imported: 0, pendingCount: 1 });
        expect(await rows(`Checking ${accountCounter}`)).to.have.length(1);
        expect(await connectionOf(checkingId)).to.include({ sync_status: "connected", last_error: null });
      });

      it("marks pending stale once the newest is older than the threshold", async function () {
        respond = (url) => json(200, accountSet({ checking: inRange(url, [pendingTxn("P1", "2026-10-14")]) }));

        const result = await service.sync();

        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ pendingCount: 1, pendingStale: true });
      });

      it("keeps the count for an account that errors, and its status stays the error's", async function () {
        respond = (url) =>
          json(200, accountSet({
            errlist: [{ code: "con.auth", msg: "Sign in again." }],
            card: inRange(url, [pendingTxn("P3", "2026-10-18")]),
          }));

        const result = await service.sync();

        expect(result.accounts.find((a) => a.accountId === cardId)).to.include({ status: "needs_reauth", pendingCount: 1 });
      });

      it("imports the charge once, after it posts, and stops reporting it", async function () {
        respond = (url) => json(200, accountSet({ checking: inRange(url, [pendingTxn("P1", "2026-10-18")]) }));
        expect((await service.sync()).accounts.find((a) => a.accountId === checkingId).pendingCount).to.equal(1);
        await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");

        respond = (url) => json(200, accountSet({ checking: inRange(url, [txn("P1", "2026-10-18", "-4.00", "PENDING COFFEE")]) }));
        const result = await service.sync();

        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 1, pendingCount: 0 });
        expect(await rows(`Checking ${accountCounter}`)).to.have.length(1);
      });
    });

    it("still imports what SimpleFIN returned for an account it reports an error on", async function () {
      respond = () =>
        json(200, accountSet({
          errlist: [{ code: "act.stale", msg: "Card data may be out of date.", account_id: "ACT-CC" }],
          card: [txn("K1", "2026-10-03", "-45.00", "GROCERY")],
        }));

      const result = await service.sync();

      expect(await rows(`Card ${accountCounter}`)).to.have.length(1);
      expect(await connectionOf(cardId)).to.include({ sync_status: "error", last_error: "SimpleFIN: Card data may be out of date." });
      expect(result.accounts.find((a) => a.accountId === cardId)).to.include({ status: "error", imported: 1 });
    });

    describe("SimpleFIN's warnings (#2440)", function () {
      const TOO_MANY = "You are making too many requests.";

      it("reports them on the result, imports the rows and leaves every account connected", async function () {
        respond = () => json(200, accountSet({ errors: [TOO_MANY], card: [txn("K1", "2026-10-03", "-45.00", "GROCERY")] }));

        const result = await service.sync();

        expect(result.warnings).to.deep.equal([TOO_MANY]);
        expect(await rows(`Card ${accountCounter}`)).to.have.length(1);
        expect(result.accounts.map((a) => a.status)).to.deep.equal(["connected", "connected"]);
        expect(await connectionOf(cardId)).to.include({ sync_status: "connected" });
      });

      it("adds a backfill request's warnings, once each, and asks for no more history after them (#2441)", async function () {
        const history = [txn("OLD", "2025-06-02", "-1.00", "Weekly"), txn("NEW", "2026-10-01", "-1.00", "Weekly")];
        respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
        await service.sync();
        await pastSyncWindow();
        fetchCalls = [];
        respond = (url) =>
          json(200, accountSet({ errors: fetchCalls.length === 1 ? [] : [TOO_MANY, "Slow down.", TOO_MANY], checking: inRange(url, history) }));

        const result = await service.sync();

        expect(fetchCalls).to.have.length(2);
        expect(result.warnings).to.deep.equal([TOO_MANY, "Slow down."]);
      });

      it("leaves warnings off a sync that got none", async function () {
        const result = await service.sync();

        expect(result).to.not.have.property("warnings");
      });
    });

    it("sets every connection to error for an errlist entry with no linked account", async function () {
      respond = () => json(200, accountSet({ errlist: [{ code: "gen.x", msg: "SimpleFIN is down for maintenance." }] }));
      await service.sync();
      for (const id of [checkingId, cardId]) {
        expect(await connectionOf(id)).to.include({ sync_status: "error", last_error: "SimpleFIN: SimpleFIN is down for maintenance." });
      }
    });

    describe("one failing bank login (#739)", function () {
      const authFailure = { code: "con.auth", msg: "Authentication required", conn_id: "CON-CARD" };
      const onTwoBanks = (errlist, accountsReturned = ["ACT-CHK", "ACT-CC"]) => () => {
        const set = accountSet({ errlist });
        set.accounts[0].conn_id = "CON-CHK";
        set.accounts[1].conn_id = "CON-CARD";
        set.accounts = set.accounts.filter((a) => accountsReturned.includes(a.id));
        return json(200, set);
      };

      it("marks only that bank's accounts; the other bank stays connected", async function () {
        respond = onTwoBanks([authFailure]);
        await service.sync();
        expect(await connectionOf(cardId)).to.include({ sync_status: "needs_reauth", last_error: "SimpleFIN: Authentication required" });
        expect(await connectionOf(checkingId)).to.include({ sync_status: "connected", last_error: null });
      });

      it("remembers each account's bank login, so one SimpleFIN later leaves out is still routed", async function () {
        respond = onTwoBanks([]);
        await service.sync();
        expect(await connectionOf(cardId)).to.include({ external_connection_id: "CON-CARD" });

        const dayLater = new Date(NOW.getTime() + SIMPLEFIN_AUTO_SYNC_AFTER_HOURS * 60 * 60 * 1000);
        service = new SimpleFinSyncService(connections, transactions, secretStore, fetchStub, () => dayLater, balanceService, holdingRepository, usage);
        respond = onTwoBanks([authFailure], ["ACT-CHK"]);
        await service.sync();
        expect(await connectionOf(cardId)).to.include({ sync_status: "needs_reauth", last_error: "SimpleFIN: Authentication required" });
        expect(await connectionOf(checkingId)).to.include({ sync_status: "connected", last_error: null });
      });

      describe("Sync now after a re-login (#1048)", function () {
        const justSynced = () =>
          dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-19 13:00:00', last_attempted_at = '2026-10-19 13:00:00' WHERE provider = 'simplefin'");
        const markCardNeedsReauth = () =>
          dbManager.runAsync("UPDATE bank_live_connections SET sync_status = 'needs_reauth' WHERE account_id = ?", [cardId]);

        it("a user's sync runs inside the window while a bank needs a re-login", async function () {
          await justSynced();
          await markCardNeedsReauth();

          const result = await service.sync({ fromUser: true });

          expect(fetchCalls).to.not.have.length(0);
          expect(result.skipped).to.equal(undefined);
        });

        it("the launch sync stays inside the window even while a bank needs a re-login", async function () {
          await justSynced();
          await markCardNeedsReauth();

          const result = await service.sync();

          expect(fetchCalls).to.have.length(0);
          expect(result.skipped).to.deep.equal({ lastSyncedAt: "2026-10-19 13:00:00" });
        });

        it("a user's sync runs inside the window when no bank needs a re-login: Sync now is the user's call (#2441)", async function () {
          await justSynced();

          const result = await service.sync({ fromUser: true });

          expect(fetchCalls).to.not.have.length(0);
          expect(result.skipped).to.equal(undefined);
        });
      });

      it("reports a needs_reauth account as such, not as a failed import (#740)", async function () {
        respond = onTwoBanks([authFailure]);
        const result = await service.sync();
        expect(result.accounts.find((a) => a.accountId === cardId).status).to.equal("needs_reauth");
        expect(result.accounts.find((a) => a.accountId === checkingId).status).to.equal("connected");
      });

      it("still imports a needs_reauth account's rows and reports them (#740)", async function () {
        respond = () => {
          const set = accountSet({ errlist: [authFailure], card: [txn("S9", "2026-10-10", "-3.00", "LATTE")] });
          set.accounts[1].conn_id = "CON-CARD";
          return json(200, set);
        };
        const result = await service.sync();
        expect(result.accounts.find((a) => a.accountId === cardId)).to.include({ status: "needs_reauth", imported: 1 });
      });

      it("clears needs_reauth to connected and nulls the error once the login works (#740)", async function () {
        respond = onTwoBanks([authFailure]);
        await service.sync();
        expect(await connectionOf(cardId)).to.include({ sync_status: "needs_reauth" });
        await dbManager.runAsync("UPDATE bank_live_connections SET last_attempted_at = '2026-10-18 09:00:00'");
        respond = onTwoBanks([]);
        await service.sync();
        expect(await connectionOf(cardId)).to.include({ sync_status: "connected", last_error: null });
      });

      it("clears the error on that bank's accounts once it is relinked and synced", async function () {
        respond = onTwoBanks([authFailure]);
        await service.sync();
        await dbManager.runAsync("UPDATE bank_live_connections SET last_attempted_at = '2026-10-18 09:00:00'");
        respond = onTwoBanks([]);
        await service.sync();
        expect(await connectionOf(cardId)).to.include({ sync_status: "connected", last_error: null });
      });
    });

    it("clears an earlier error once a sync succeeds", async function () {
      respond = () => json(402, "");
      await service.sync();
      await dbManager.runAsync("UPDATE bank_live_connections SET last_attempted_at = '2026-10-18 09:00:00'");
      respond = () => json(200, accountSet());
      await service.sync();
      expect(await connectionOf(checkingId)).to.include({ sync_status: "connected", last_error: null });
    });    it("asks to reconnect when the saved token can't be decrypted here", async function () {
      const otherMachine = new SecretStore(new HouseholdSecretRepository(dbManager), new AesGcmSecretCipher(nodeCrypto.randomBytes(32).toString("hex")));
      service = new SimpleFinSyncService(connections, transactions, otherMachine, fetchStub, () => NOW, balanceService, holdingRepository, usage);

      await service.sync();

      expect(fetchCalls).to.have.length(0);
      for (const id of [checkingId, cardId]) {
        expect(await connectionOf(id)).to.include({
          sync_status: "error",
          last_error: "Reconnect: this computer can't read the saved SimpleFIN token.",
        });
      }
    });

    it("asks to connect a token when none is saved", async function () {
      await secretStore.delete(SIMPLEFIN_SECRET_NAME);
      await service.sync();
      expect(fetchCalls).to.have.length(0);
      expect(await connectionOf(checkingId)).to.include({
        sync_status: "error",
        last_error: "No SimpleFIN token is saved. Connect a new token.",
      });
    });

    it("does nothing without SimpleFIN connections", async function () {
      await dbManager.runAsync("DELETE FROM bank_live_connections WHERE provider = 'simplefin'");
      const result = await service.sync();
      expect(fetchCalls).to.have.length(0);
      expect(result.accounts).to.deep.equal([]);
    });

    it("records the attempt on success as well as the sync time", async function () {
      await service.sync();

      expect(await connectionOf(checkingId)).to.include({
        last_synced_at: "2026-10-19 15:00:00",
        last_attempted_at: "2026-10-19 15:00:00",
      });
    });

    it("records the attempt and the error when the sync fails, so a failed attempt is not mistaken for never syncing", async function () {
      respond = () => json(403, "Forbidden");

      await service.sync();

      expect(await connectionOf(checkingId)).to.include({
        sync_status: "error",
        last_synced_at: null,
        last_attempted_at: "2026-10-19 15:00:00",
      });
    });
  });

  describe("the bank's balance (#748)", function () {
    function withBalances(checking, card) {
      return {
        errlist: [],
        connections: [],
        accounts: [
          { id: "ACT-CHK", name: "Checking", currency: "USD", ...checking },
          { id: "ACT-CC", name: "Card", currency: "USD", ...card },
        ],
      };
    }

    async function snapshots(accountId) {
      return dbManager.allAsync(
        "SELECT balance_date, balance FROM bank_balance_snapshots WHERE account_id = ? ORDER BY balance_date",
        [accountId],
      );
    }

    it("records each account's balance at the bank's balance-date", async function () {
      respond = () =>
        json(200, withBalances(
          { balance: "100.00", "balance-date": at("2026-10-19T10:00:00Z"), transactions: [txn("C1", "2026-10-10", "100.00", "Pay")] },
          { balance: "-50.00", "balance-date": at("2026-10-18T10:00:00Z"), transactions: [] },
        ));

      await service.sync();

      expect(await snapshots(checkingId)).to.deep.equal([{ balance_date: "2026-10-19", balance: 100 }]);
      expect(await snapshots(cardId)).to.deep.equal([{ balance_date: "2026-10-18", balance: -50 }]);
    });

    it("records the pending total it left out of the ledger beside the balance (#1009)", async function () {
      const pending = { ...txn("P1", "2026-10-18", "-12.50", "PENDING"), pending: true };
      respond = () =>
        json(200, withBalances({ balance: "87.50", "balance-date": at("2026-10-19T10:00:00Z"), transactions: [txn("C1", "2026-10-10", "100.00", "Pay"), pending] }, {}));

      await service.sync();

      const [row] = await dbManager.allAsync("SELECT pending_total FROM bank_balance_snapshots WHERE account_id = ?", [checkingId]);
      expect(row.pending_total).to.equal(-12.5);
      expect((await balanceService.getChecks())[checkingId].status).to.equal("baseline");
    });

    it("records how many pending rows made the pending total (#1889)", async function () {
      const pending = (id, amount) => ({ ...txn(id, "2026-10-18", amount, "PENDING"), pending: true });
      respond = () =>
        json(200, withBalances({ balance: "87.50", "balance-date": at("2026-10-19T10:00:00Z"), transactions: [pending("P1", "-12.50"), pending("P2", "-7.50")] }, {}));

      await service.sync();

      const [row] = await dbManager.allAsync("SELECT pending_total, pending_count FROM bank_balance_snapshots WHERE account_id = ?", [checkingId]);
      expect(row).to.deep.equal({ pending_total: -20, pending_count: 2 });
    });

    it("dates a balance the bank left undated with the sync's day", async function () {
      respond = () => json(200, withBalances({ balance: "100.00" }, {}));

      await service.sync();

      expect((await snapshots(checkingId))[0].balance_date).to.equal("2026-10-19");
    });

    it("records nothing for an account the bank reported no balance for, not a zero", async function () {
      respond = () => json(200, withBalances({}, { balance: "-50.00", "balance-date": at("2026-10-19T10:00:00Z") }));

      await service.sync();

      expect(await snapshots(checkingId)).to.deep.equal([]);
      expect(await snapshots(cardId)).to.have.length(1);
    });

    it("updates the snapshot when the same date syncs again", async function () {
      respond = () => json(200, withBalances({ balance: "100.00", "balance-date": at("2026-10-19T10:00:00Z") }, {}));
      await service.sync();
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");
      respond = () => json(200, withBalances({ balance: "120.00", "balance-date": at("2026-10-19T11:00:00Z") }, {}));

      await service.sync();

      expect(await snapshots(checkingId)).to.deep.equal([{ balance_date: "2026-10-19", balance: 120 }]);
    });

    it("records nothing for an account SimpleFIN reported a problem with", async function () {
      respond = () =>
        json(200, {
          ...withBalances({ balance: "100.00", "balance-date": at("2026-10-19T10:00:00Z") }, {}),
          errlist: [{ code: "act.auth", msg: "Account trouble", account_id: "ACT-CHK" }],
        });

      await service.sync();

      expect(await snapshots(checkingId)).to.deep.equal([]);
    });

    it("leaves fi-fore's calculated balance alone", async function () {
      respond = () =>
        json(200, withBalances(
          { balance: "9999.00", "balance-date": at("2026-10-19T10:00:00Z"), transactions: [txn("C1", "2026-10-10", "-20.00", "Coffee")] },
          {},
        ));

      await service.sync();

      expect((await accounts.getBalanceWithDiscrepancy(checkingId)).calculated_balance).to.equal(-20);
    });

    it("still completes the sync when the balance can't be kept", async function () {
      const failing = { recordSnapshot: async () => { throw new Error("database is locked"); } };
      service = new SimpleFinSyncService(connections, transactions, secretStore, fetchStub, () => NOW, failing, holdingRepository, usage);
      respond = () =>
        json(200, withBalances(
          { balance: "100.00", "balance-date": at("2026-10-19T10:00:00Z"), transactions: [txn("C1", "2026-10-10", "-20.00", "Coffee")] },
          { balance: "-5.00", "balance-date": at("2026-10-19T10:00:00Z"), transactions: [txn("K1", "2026-10-10", "-5.00", "Snack")] },
        ));

      const result = await service.sync();

      expect(result.accounts.map((a) => a.status)).to.deep.equal(["connected", "connected"]);
      expect(await rows(`Checking ${accountCounter}`)).to.have.length(1);
      expect((await connectionOf(checkingId)).last_synced_at).to.equal("2026-10-19 15:00:00");
    });

    it("derives the starting balance from the bank on the first sync of a linked account", async function () {
      respond = () =>
        json(200, withBalances(
          { balance: "100.00", "balance-date": at("2026-10-19T10:00:00Z"), transactions: [txn("C1", "2026-10-10", "-20.00", "Coffee")] },
          {},
        ));

      await service.sync();

      const check = (await balanceService.getChecks())[checkingId];
      expect(check).to.include({ status: "baseline", startingBalance: 120 });
    });

    describe("history backfill keeps the bank's anchor (#1971)", function () {
      const BANK_DAY = at("2026-10-19T10:00:00Z");
      // Rows inside the first sync's reach, netting +$500.
      const recent = [txn("R1", "2026-09-25", "2000.00", "Pay"), txn("R2", "2026-10-05", "-900.00", "Rent"), txn("R3", "2026-10-15", "-600.00", "Groceries")];
      // Older rows, all before the first sync's reach, so only the backfill fetches them; they net -$1,200.
      const older = [txn("O1", "2026-02-25", "-500.00", "Old rent"), txn("O2", "2026-03-20", "-400.00", "Old groceries"), txn("O3", "2026-04-15", "-300.00", "Old bills")];
      const pendingCharge = { ...txn("P1", "2026-10-18", "-100.00", "PENDING COFFEE"), pending: true };
      const bankSays = (balance, list) => (url) => json(200, withBalances({ balance, "balance-date": BANK_DAY, transactions: inRange(url, list) }, {}));
      const pastWindow = () =>
        dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");
      const { accountBalance } = require("../dist/utils/accountSummary");
      const currentCash = async (id) => accountBalance((await container.get("accountService").getAllAccountsWithStats()).find((a) => a.id === id));
      const checkOf = async (id) => (await balanceService.getChecks())[id];
      const openingOf = async (id) =>
        (await dbManager.allAsync("SELECT opening_balance FROM bank_balance_snapshots WHERE account_id = ? ORDER BY balance_date", [id]))[0].opening_balance;

      async function firstSyncThenBackfill(balance, firstRows, laterRows) {
        respond = bankSays(balance, firstRows);
        await service.sync();
        await pastWindow();
        respond = bankSays(balance, laterRows);
        return service.sync();
      }

      it("still reads the bank's $4,000 after a backfill of older rows netting -$1,200", async function () {
        const result = await firstSyncThenBackfill("4000.00", recent, [...recent, ...older]);

        expect(result.accounts.find((a) => a.accountId === checkingId)).to.include({ backfilled: 3 });
        expect(await currentCash(checkingId)).to.equal(4000);
        expect((await accounts.getBalanceWithDiscrepancy(checkingId)).calculated_balance).to.equal(-700);
        expect(await openingOf(checkingId)).to.equal(4700);
        expect((await checkOf(checkingId)).status).to.equal("baseline");
        expect(await balanceService.getCashGaps()).to.deep.equal([]);
      });

      it("keeps the pending the bank counted out of the opening, before and after it posts", async function () {
        await firstSyncThenBackfill("3900.00", [...recent, pendingCharge], [...recent, pendingCharge, ...older]);

        expect(await currentCash(checkingId)).to.equal(4000);
        expect((await checkOf(checkingId)).status).to.equal("baseline");

        await pastWindow();
        respond = bankSays("3900.00", [...recent, txn("P1", "2026-10-18", "-100.00", "COFFEE"), ...older]);
        await service.sync();

        expect(await currentCash(checkingId)).to.equal(3900);
        expect((await checkOf(checkingId)).status).to.equal("baseline");
      });

      it("moves the opening once, however often the same window is fetched again", async function () {
        await firstSyncThenBackfill("4000.00", recent, [...recent, ...older]);
        await pastWindow();
        await dbManager.runAsync("UPDATE bank_live_connections SET history_backfilled_to = ?, history_empty_windows = 0, history_complete = 0", [FIRST_SYNC_START]);

        await service.sync();
        await pastWindow();
        await service.sync();

        expect(await openingOf(checkingId)).to.equal(4700);
        expect(await currentCash(checkingId)).to.equal(4000);
      });

      it("never touches an account a statement balance the household entered anchors", async function () {
        respond = bankSays("4000.00", recent);
        await service.sync();
        await container.get("statementBalanceRepository").createStatementBalance({ account_id: checkingId, statement_date: "2026-09-30", balance: 3000 });
        const cashBefore = await currentCash(checkingId);
        await pastWindow();
        respond = bankSays("4000.00", [...recent, ...older]);

        await service.sync();

        expect(await openingOf(checkingId)).to.equal(3500);
        expect(await currentCash(checkingId)).to.equal(cashBefore);
      });
    });
  });

  describe("investment holdings (#2420)", function () {
    const position = (symbol, shares, value) => ({ id: `HOL-${symbol}`, currency: "USD", description: `${symbol} Inc`, symbol, shares, market_value: value, cost_basis: "0.00", purchase_price: "0.00" });
    const withHoldings = (holdings, errlist = []) => ({
      errlist,
      connections: [],
      accounts: [{ id: "ACT-CHK", name: "Checking", currency: "USD", balance: "100", transactions: [], ...(holdings ? { holdings } : {}) }],
    });

    async function syncAgain() {
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = NULL, last_attempted_at = NULL");
      await service.sync();
    }

    async function positions(accountId) {
      return dbManager.allAsync("SELECT symbol, description, shares, market_value FROM investment_holdings WHERE account_id = ? ORDER BY symbol", [accountId]);
    }

    it("keeps the positions each sync reports, replacing the last set", async function () {
      respond = () => json(200, withHoldings([position("AAA", "2", "200.00"), position("BBB", "1.5", "30.25")]));
      await syncAgain();
      respond = () => json(200, withHoldings([position("BBB", "3", "60.50")]));
      await syncAgain();

      expect(await positions(checkingId)).to.deep.equal([{ symbol: "BBB", description: "BBB Inc", shares: 3, market_value: 60.5 }]);
    });

    it("clears the positions when the bank lists none", async function () {
      respond = () => json(200, withHoldings([position("AAA", "2", "200.00")]));
      await syncAgain();
      respond = () => json(200, withHoldings(undefined));
      await syncAgain();

      expect(await positions(checkingId)).to.deep.equal([]);
    });

    it("keeps the last positions when the account fails", async function () {
      respond = () => json(200, withHoldings([position("AAA", "2", "200.00")]));
      await syncAgain();
      respond = () => json(200, withHoldings([], [{ code: "act.err", account_id: "ACT-CHK", msg: "Down" }]));
      await syncAgain();

      expect((await positions(checkingId)).map((p) => p.symbol)).to.deep.equal(["AAA"]);
    });

    it("forgets the positions with the link, like the bank's balances", async function () {
      respond = () => json(200, withHoldings([position("AAA", "2", "200.00")]));
      await syncAgain();
      await container.get("bankLiveConnectionRepository").delete(checkingId);

      expect(await positions(checkingId)).to.deep.equal([]);
    });

    it("forgets every SimpleFIN account's positions on disconnect", async function () {
      respond = () => json(200, withHoldings([position("AAA", "2", "200.00")]));
      await syncAgain();
      await service.disconnect();

      expect(await positions(checkingId)).to.deep.equal([]);
    });
  });

  describe("the request count and its guard (#2441)", function () {
    const HOUR = 60 * 60 * 1000;
    const kinds = async () => (await dbManager.allAsync("SELECT kind FROM simplefin_requests ORDER BY id")).map((r) => r.kind);
    const spend = async (count, { warned = false } = {}) => {
      for (let i = 0; i < count; i++) await usage.record("sync", { status: 200, warned }, new Date(NOW.getTime() - HOUR));
    };
    const pastWindow = () =>
      dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");
    const deepHistory = () => {
      const list = [];
      for (let day = Date.parse("2024-01-01T00:00:00Z"); day < NOW.getTime(); day += 7 * 86400 * 1000) {
        list.push(txn(`D${day}`, new Date(day).toISOString().slice(0, 10), "-1.00", "Weekly"));
      }
      return list;
    };

    it("records the day's requests as sync and each history window as backfill", async function () {
      const history = deepHistory();
      respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
      await service.sync();
      await pastWindow();

      await service.sync();

      expect(await kinds()).to.deep.equal([
        ...Array(SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS).fill("sync"),
        "sync",
        ...Array(SIMPLEFIN_BACKFILL_REQUESTS_PER_SYNC).fill("backfill"),
      ]);
    });

    it("records Manage accounts' list, and a failed request with its status", async function () {
      await service.buildMapping([]);
      respond = () => json(402, "");
      await service.sync();

      const rows = await dbManager.allAsync("SELECT kind, http_status FROM simplefin_requests ORDER BY id");
      expect(rows).to.deep.equal([
        { kind: "accounts", http_status: 200 },
        { kind: "sync", http_status: 402 },
      ]);
    });

    it("holds Sync now at 24 requests without asking SimpleFIN, and says until when", async function () {
      await spend(24);

      const result = await service.sync({ fromUser: true });

      expect(fetchCalls).to.have.length(0);
      expect(result.accounts).to.deep.equal([]);
      expect(result.held).to.deep.equal({ reason: "limit", until: "2026-10-20 14:00:00", hours: 23 });
    });

    it("holds a sync whose day's request spans more 45-day chunks than the room left", async function () {
      await service.sync();
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-07-01 09:00:00', last_attempted_at = '2026-07-01 09:00:00'");
      await spend(24 - SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS - 2);
      fetchCalls = [];

      const result = await service.sync({ fromUser: true });

      expect(fetchCalls).to.have.length(0);
      expect(result.held).to.include({ reason: "limit" });
    });

    it("holds the launch sync at the guard too", async function () {
      await service.sync();
      await pastWindow();
      await spend(20);
      fetchCalls = [];

      const result = await service.sync();

      expect(fetchCalls).to.have.length(0);
      expect(result.held).to.include({ reason: "limit" });
    });

    it("holds Sync now for a day after SimpleFIN sent a warning", async function () {
      await spend(1, { warned: true });

      const result = await service.sync({ fromUser: true });

      expect(fetchCalls).to.have.length(0);
      expect(result.held).to.deep.equal({ reason: "warning", until: "2026-10-20 14:00:00", hours: 23 });
    });

    it("cuts the backfill to the room left under 24", async function () {
      const history = deepHistory();
      respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
      await service.sync();
      await pastWindow();
      await spend(24 - SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS - 3);
      fetchCalls = [];

      await service.sync({ fromUser: true });

      expect(fetchCalls).to.have.length(3);
      expect((await usage.getUsage(NOW)).count).to.equal(24);
    });

    it("makes no backfill request once the day's request brings a warning", async function () {
      const history = deepHistory();
      respond = (url) => json(200, accountSet({ checking: inRange(url, history) }));
      await service.sync();
      await pastWindow();
      respond = (url) => json(200, accountSet({ errors: ["You are making too many requests."], checking: inRange(url, history) }));
      fetchCalls = [];

      const result = await service.sync({ fromUser: true });

      expect(fetchCalls).to.have.length(1);
      expect(result.warnings).to.deep.equal(["You are making too many requests."]);
    });
  });

  describe("one sync at a time per household (#2488)", function () {
    let release;
    const holdFetch = () => {
      const gate = new Promise((resolve) => (release = resolve));
      respond = async () => {
        await gate;
        return json(200, accountSet());
      };
    };
    const sameHousehold = () => {
      const other = ServiceContainer.forDatabase(dbManager);
      return new SimpleFinSyncService(
        other.get("bankLiveConnectionService"), other.get("transactionService"), secretStore, fetchStub, () => NOW,
        other.get("bankBalanceService"), other.get("investmentHoldingRepository"), other.get("simpleFinUsageService"),
      );
    };

    it("answers a second Sync now with the running sync's result, without asking SimpleFIN again", async function () {
      holdFetch();
      const first = service.sync({ fromUser: true });
      const second = service.sync({ fromUser: true });
      release();

      const [a, b] = await Promise.all([first, second]);

      expect(b).to.equal(a);
      expect(fetchCalls).to.have.length(SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS);
      expect((await usage.getUsage(NOW)).count).to.equal(SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS);
    });

    it("joins across the per-request services server mode builds for one household", async function () {
      holdFetch();
      const first = service.sync();
      const second = sameHousehold().sync({ fromUser: true });
      release();

      const [a, b] = await Promise.all([first, second]);

      expect(b).to.equal(a);
      expect(fetchCalls).to.have.length(SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS);
    });

    it("runs the next sync once the running one has finished, or failed", async function () {
      respond = () => json(402, "");
      await service.sync({ fromUser: true });
      respond = () => json(200, accountSet());

      const after = await service.sync({ fromUser: true });

      expect(fetchCalls).to.have.length(1 + SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS);
      expect(after.accounts.every((a) => !a.error)).to.equal(true);
    });

    it("doesn't make another household wait", async function () {
      const otherDb = DatabaseManager.getTestInstance(getTestDatabasePath("simplefin-sync-other-household"));
      await otherDb.waitUntilReady();
      const other = ServiceContainer.forDatabase(otherDb);
      const elsewhere = new SimpleFinSyncService(
        other.get("bankLiveConnectionService"), other.get("transactionService"), secretStore, fetchStub, () => NOW,
        other.get("bankBalanceService"), other.get("investmentHoldingRepository"), other.get("simpleFinUsageService"),
      );
      holdFetch();
      const running = service.sync({ fromUser: true });

      try {
        expect(await elsewhere.sync({ fromUser: true })).to.deep.equal({ accounts: [] });
      } finally {
        release();
        await running;
        await otherDb.close();
      }
    });
  });

  describe("the sync window", function () {
    it("is 8 hours, so an evening and the next morning can both sync (#2433)", function () {
      expect(SIMPLEFIN_AUTO_SYNC_AFTER_HOURS).to.equal(8);
    });

    it("skips a sync when the newest successful one is inside the window, without calling SimpleFIN", async function () {
      await service.sync();
      fetchCalls = [];

      const result = await service.sync();

      expect(fetchCalls).to.have.length(0);
      expect(result.accounts).to.deep.equal([]);
      expect(result.skipped).to.include({ lastSyncedAt: "2026-10-19 15:00:00" });
    });

    describe("a failing account (#819)", function () {
      const hoursAgo = (h) => toDbTimestamp(new Date(NOW.getTime() - h * 60 * 60 * 1000));
      const setTimes = (id, synced, attempted) =>
        dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = ?, last_attempted_at = ? WHERE account_id = ?", [synced, attempted, id]);

      it("waits out the window after its last attempt, so launches don't spend a request each", async function () {
        await setTimes(checkingId, hoursAgo(2), hoursAgo(2));
        await setTimes(cardId, null, hoursAgo(1));

        const result = await service.sync();

        expect(fetchCalls).to.have.length(0);
        expect(result.skipped).to.include({ lastSyncedAt: hoursAgo(2) });
      });

      it("is retried once its last attempt is a window old", async function () {
        await setTimes(checkingId, hoursAgo(2), hoursAgo(2));
        await setTimes(cardId, null, hoursAgo(8));

        const result = await service.sync();

        expect(fetchCalls).to.not.be.empty;
        expect(result.skipped).to.equal(undefined);
      });

      it("still syncs an account that was just linked and never tried", async function () {
        await setTimes(checkingId, hoursAgo(2), hoursAgo(2));
        await setTimes(cardId, null, null);

        await service.sync();

        expect(fetchCalls).to.not.be.empty;
      });

      it("skips with every account healthy and recent", async function () {
        await setTimes(checkingId, hoursAgo(2), hoursAgo(2));
        await setTimes(cardId, hoursAgo(3), hoursAgo(3));

        await service.sync();

        expect(fetchCalls).to.have.length(0);
      });
    });

    it("syncs again once the window has passed", async function () {
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-19 06:59:59', last_attempted_at = '2026-10-19 06:59:59'");

      const result = await service.sync();

      expect(fetchCalls).to.not.be.empty;
      expect(result.skipped).to.equal(undefined);
      expect(await connectionOf(checkingId)).to.include({ last_synced_at: "2026-10-19 15:00:00" });
    });

    it("syncs again at the window's edge rather than one second early", async function () {
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-19 07:00:00', last_attempted_at = '2026-10-19 07:00:00'");

      await service.sync();

      expect(fetchCalls).to.not.be.empty;
    });

    it("syncs rather than skipping forever when the saved time can't be read", async function () {
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = 'not a timestamp'");

      await service.sync();

      expect(fetchCalls).to.not.be.empty;
    });

    it("holds a retry after a failed attempt until the window passes, without counting it as a sync (#819)", async function () {
      respond = () => json(403, "Forbidden");
      await service.sync();
      expect(await connectionOf(checkingId)).to.include({ sync_status: "error", last_synced_at: null });
      fetchCalls = [];
      respond = () => json(200, accountSet());

      const result = await service.sync();

      expect(fetchCalls).to.have.length(0);
      expect(result.skipped).to.not.equal(undefined);
    });

    it("lets a newly connected token sync at once after a failure (#819)", async function () {
      respond = () => json(403, "Forbidden");
      await service.sync();
      fetchCalls = [];
      respond = () => json(200, ACCESS_URL);
      await service.connect(SETUP_TOKEN);
      fetchCalls = [];
      respond = () => json(200, accountSet());

      await service.sync();

      expect(fetchCalls).to.not.be.empty;
    });

    it("uses the oldest success, so one fresh account can't hold back the rest", async function () {
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-19 14:00:00', last_attempted_at = '2026-10-19 14:00:00' WHERE external_account_id = 'ACT-CHK'");
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-10 09:00:00', last_attempted_at = '2026-10-10 09:00:00' WHERE external_account_id = 'ACT-CC'");

      await service.sync();

      expect(fetchCalls).to.not.be.empty;
    });

    it("doesn't skip for an account that has never synced", async function () {
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-19 14:00:00', last_attempted_at = '2026-10-19 14:00:00' WHERE external_account_id = 'ACT-CHK'");

      await service.sync();

      expect(fetchCalls).to.not.be.empty;
    });
  });

  describe("isConnected", function () {
    it("is true once an Access URL is saved, even with no account linked yet", async function () {
      await dbManager.runAsync("DELETE FROM bank_live_connections");
      expect(await service.isConnected()).to.equal(true);
    });

    it("is false without a saved Access URL", async function () {
      await secretStore.delete(SIMPLEFIN_SECRET_NAME);
      expect(await service.isConnected()).to.equal(false);
    });
  });

  describe("buildMapping", function () {
    function balances(accountsList, connectionsList = [{ conn_id: "CON-1", name: "First Bank" }]) {
      return () => json(200, { errlist: [], connections: connectionsList, accounts: accountsList });
    }

    it("lists SimpleFIN accounts with name, institution and balance, asking for balances only", async function () {
      await dbManager.runAsync("DELETE FROM bank_live_connections");
      respond = balances([{ id: "SF-1", name: "Joint Savings", conn_id: "CON-1", currency: "USD", balance: "1234.50" }]);

      const mapping = await service.buildMapping([]);

      expect(fetchCalls).to.have.length(1);
      expect(new URL(fetchCalls[0].url).searchParams.get("balances-only")).to.equal("1");
      expect(mapping.rows).to.deep.equal([
        {
          id: "SF-1",
          name: "Joint Savings",
          institution: "First Bank",
          balance: 1234.5,
          selectedAccountId: null,
          suggested: false,
          guessedType: "cash",
          newAccount: { name: "Joint Savings", accountType: "cash" },
        },
      ]);
    });

    describe("the institution's sign-in pages (#741)", function () {
      const stored = () => dbManager.allAsync("SELECT provider, external_connection_id, name, org_url, sfin_url FROM provider_connections ORDER BY external_connection_id");

      beforeEach(() => dbManager.runAsync("DELETE FROM provider_connections"));

      it("saves org_url and sfin_url per connection", async function () {
        respond = balances(
          [{ id: "SF-1", name: "Savings", conn_id: "CON-1", currency: "USD" }],
          [{ conn_id: "CON-1", name: "First Bank", org_url: "https://www.firstbank.example/", sfin_url: "https://beta-bridge.simplefin.org/connect/1" }],
        );

        await service.buildMapping([]);

        expect(await stored()).to.deep.equal([
          { provider: "simplefin", external_connection_id: "CON-1", name: "First Bank", org_url: "https://www.firstbank.example/", sfin_url: "https://beta-bridge.simplefin.org/connect/1" },
        ]);
      });

      it("refreshes a connection it already holds", async function () {
        respond = balances([], [{ conn_id: "CON-1", name: "First Bank", org_url: "https://old.example/" }]);
        await service.buildMapping([]);
        respond = balances([], [{ conn_id: "CON-1", name: "First Bank", org_url: "https://new.example/" }]);
        await service.buildMapping([]);

        expect((await stored()).map((r) => r.org_url)).to.deep.equal(["https://new.example/"]);
      });

      it("drops a URL that fails validation instead of storing it", async function () {
        respond = balances([], [
          { conn_id: "CON-1", name: "Bad", org_url: "javascript:alert(1)", sfin_url: "https://evil.example/" },
          { conn_id: "CON-2", name: "Plain", org_url: "http://plain.example/" },
          { conn_id: "CON-3", name: "None" },
        ]);

        await service.buildMapping([]);

        expect((await stored()).map((r) => [r.external_connection_id, r.org_url, r.sfin_url])).to.deep.equal([
          ["CON-1", null, null],
          ["CON-2", null, null],
          ["CON-3", null, null],
        ]);
      });

      it("lists the URLs on the account links that belong to that connection", async function () {
        respond = balances(
          [{ id: "ACT-CHK", name: "Checking", conn_id: "CON-1", currency: "USD" }],
          [{ conn_id: "CON-1", name: "First Bank", org_url: "https://www.firstbank.example/" }],
        );
        await service.buildMapping([]);
        await dbManager.runAsync("UPDATE bank_live_connections SET external_connection_id = 'CON-1' WHERE account_id = ?", [checkingId]);

        const listing = (await connections.getAll()).find((c) => c.account_id === checkingId);
        const other = (await connections.getAll()).find((c) => c.account_id === cardId);

        expect(listing).to.include({ org_url: "https://www.firstbank.example/", sfin_url: null });
        expect(other).to.include({ org_url: null, sfin_url: null });
      });
    });

    it("guesses each row's type from its balance, for a new account", async function () {
      respond = balances([
        { id: "SF-1", name: "Card", currency: "USD", balance: "-12.34" },
        { id: "SF-2", name: "Savings", currency: "USD", balance: "500" },
        { id: "SF-3", name: "No balance", currency: "USD" },
      ]);

      const mapping = await service.buildMapping([]);

      expect(mapping.rows.map((r) => r.guessedType)).to.deep.equal(["credit", "cash", "cash"]);
    });

    it("preselects Investment for a retirement account by its name or its bank's, and carries it into the new account (#1887)", async function () {
      respond = balances(
        [
          { id: "SF-1", name: "Fidelity 401(k)", conn_id: "CON-1", currency: "USD", balance: "180000" },
          { id: "SF-2", name: "Everyday", conn_id: "CON-2", currency: "USD", balance: "900" },
          { id: "SF-3", name: "Checking", conn_id: "CON-1", currency: "USD", balance: "900" },
        ],
        [{ conn_id: "CON-1", name: "First Bank" }, { conn_id: "CON-2", name: "Vanguard Brokerage" }],
      );

      const mapping = await service.buildMapping([]);

      expect(mapping.rows.map((r) => r.guessedType)).to.deep.equal(["investment", "investment", "cash"]);
      expect(mapping.rows[0].newAccount).to.deep.equal({ name: "Fidelity 401(k)", accountType: "investment" });
    });

    it("preselects a unique case-insensitive name match as suggested, asking no date (#2173)", async function () {
      await dbManager.runAsync("DELETE FROM bank_live_connections");
      const name = `Checking ${accountCounter}`;
      await csvRow(name, "2026-09-30", "CSV");
      respond = balances([{ id: "SF-1", name: name.toUpperCase(), conn_id: "CON-1", currency: "USD", balance: "1" }]);

      const mapping = await service.buildMapping([
        { id: checkingId, name },
        { id: cardId, name: `Card ${accountCounter}` },
      ]);

      expect(mapping.rows[0]).to.include({ selectedAccountId: checkingId, suggested: true });
      expect(mapping.rows[0]).not.to.have.any.keys("cutoverDate", "cutoverEdited");
      expect(mapping.options).to.deep.equal([
        { id: checkingId, name },
        { id: cardId, name: `Card ${accountCounter}` },
      ]);
    });

    it("defaults an unmatched account to New account, not Skip (#793)", async function () {
      await dbManager.runAsync("DELETE FROM bank_live_connections");
      respond = balances([{ id: "SF-1", name: "Joint Savings", conn_id: "CON-1", currency: "USD", balance: "1234.50" }]);

      const mapping = await service.buildMapping([{ id: checkingId, name: `Checking ${accountCounter}` }]);

      expect(mapping.rows[0]).to.deep.equal({
        id: "SF-1",
        name: "Joint Savings",
        institution: "First Bank",
        balance: 1234.5,
        selectedAccountId: null,
        suggested: false,
        guessedType: "cash",
        newAccount: { name: "Joint Savings", accountType: "cash" },
      });
    });

    it("defaults to New account when two fi-fore accounts share the name", async function () {
      await dbManager.runAsync("DELETE FROM bank_live_connections");
      respond = balances([{ id: "SF-1", name: "Dup", currency: "USD", balance: "1" }]);

      const mapping = await service.buildMapping([
        { id: checkingId, name: "Dup" },
        { id: cardId, name: "dup" },
      ]);

      expect(mapping.rows[0]).to.include({ selectedAccountId: null, suggested: false, institution: null });
      expect(mapping.rows[0].newAccount).to.deep.equal({ name: "Dup", accountType: "cash" });
    });

    it("suggests nothing when two SimpleFIN accounts match the same fi-fore account", async function () {
      await dbManager.runAsync("DELETE FROM bank_live_connections");
      const name = `Checking ${accountCounter}`;
      respond = balances([
        { id: "SF-1", name, currency: "USD", balance: "1" },
        { id: "SF-2", name, currency: "USD", balance: "2" },
      ]);

      const mapping = await service.buildMapping([{ id: checkingId, name }]);

      expect(mapping.rows.map((r) => r.selectedAccountId)).to.deep.equal([null, null]);
      expect(mapping.rows.map((r) => r.suggested)).to.deep.equal([false, false]);
      expect(mapping.rows.map((r) => r.newAccount)).to.deep.equal([
        { name, accountType: "cash" },
        { name, accountType: "cash" },
      ]);
    });

    it("doesn't offer an account another provider already links", async function () {
      respond = balances([]);
      const mapping = await service.buildMapping([
        { id: checkingId, name: "Checking" },
        { id: manualId, name: "Manual" },
      ]);
      expect(mapping.options.map((o) => o.id)).to.deep.equal([checkingId]);
    });

    it("doesn't suggest an account another provider already links", async function () {
      const name = `Manual ${accountCounter}`;
      respond = balances([{ id: "SF-1", name, currency: "USD", balance: "1" }]);

      const mapping = await service.buildMapping([{ id: manualId, name }]);

      expect(mapping.rows[0]).to.include({ selectedAccountId: null, suggested: false });
    });

    it("passes on SimpleFIN's errors, since a failing bank login hides its accounts", async function () {
      respond = () =>
        json(200, {
          errlist: [
            { code: "con.auth", msg: "First Bank needs you to sign in again." },
            { code: "con.auth", msg: "First Bank needs you to sign in again." },
          ],
          connections: [],
          accounts: [],
        });

      const mapping = await service.buildMapping([]);

      expect(mapping.notices).to.deep.equal([{ code: "con.auth", msg: "First Bank needs you to sign in again." }]);
    });

    it("keeps errors that differ only in their bank login or account, with their code (#739)", async function () {
      const auth = { code: "con.auth", msg: "Authentication required" };
      respond = () =>
        json(200, {
          errlist: [
            { ...auth, conn_id: "CON-A" },
            { ...auth, conn_id: "CON-A" },
            { ...auth, conn_id: "CON-B" },
            { code: "act.failed", msg: "Authentication required", account_id: "ACT-1" },
          ],
          connections: [],
          accounts: [],
        });

      const mapping = await service.buildMapping([]);

      expect(mapping.notices).to.deep.equal([
        { ...auth, conn_id: "CON-A" },
        { ...auth, conn_id: "CON-B" },
        { code: "act.failed", msg: "Authentication required", account_id: "ACT-1" },
      ]);
    });

    it("lists each SimpleFIN login with its accounts, including a login whose accounts are missing (#1466)", async function () {
      respond = () =>
        json(200, {
          errlist: [{ code: "con.auth", msg: "Authentication required", conn_id: "CON-2" }],
          connections: [
            { conn_id: "CON-1", name: "Capital One" },
            { conn_id: "CON-2", name: "Capital One" },
          ],
          accounts: [
            { id: "ACT-1", name: "360 Checking", conn_id: "CON-1", currency: "USD", balance: "10" },
            { id: "ACT-2", name: "Quicksilver", conn_id: "CON-1", currency: "USD", balance: "-5" },
          ],
        });

      const mapping = await service.buildMapping([]);

      expect(mapping.connections).to.deep.equal([
        { id: "CON-1", name: "Capital One", accounts: [{ id: "ACT-1", name: "360 Checking" }, { id: "ACT-2", name: "Quicksilver" }] },
        { id: "CON-2", name: "Capital One", accounts: [] },
      ]);
    });

    it("selects the current links", async function () {
      respond = balances([
        { id: "ACT-CC", name: `Checking ${accountCounter}`, currency: "USD", balance: "-50" },
        { id: "ACT-NEW", name: "Unlinked", currency: "USD", balance: "0" },
      ]);

      const mapping = await service.buildMapping([
        { id: checkingId, name: `Checking ${accountCounter}` },
        { id: cardId, name: `Card ${accountCounter}` },
      ]);

      expect(mapping.rows[0]).to.include({ selectedAccountId: cardId, suggested: false });
      expect(mapping.rows[1]).to.include({ selectedAccountId: null });
    });
  });

  describe("saveLinks", function () {
    it("replaces the SimpleFIN links with the mapping, leaving other providers alone", async function () {
      await service.saveLinks(
        [
          { externalAccountId: "ACT-CHK", accountId: checkingId },
          { externalAccountId: "ACT-NEW", accountId: cardId },
        ],
        ["ACT-CHK", "ACT-CC", "ACT-NEW"],
      );

      expect(await connectionOf(checkingId)).to.include({ external_account_id: "ACT-CHK" });
      expect(await connectionOf(cardId)).to.include({ external_account_id: "ACT-NEW" });
      expect(await connectionOf(manualId)).to.include({ provider: "other-provider" });
    });

    it("removes the link of an account the mapping skips", async function () {
      await service.saveLinks([{ externalAccountId: "ACT-CHK", accountId: checkingId }], ["ACT-CHK", "ACT-CC"]);
      expect(await connectionOf(cardId)).to.equal(null);
    });

    it("keeps the link of an account the mapping didn't show, e.g. while its bank login fails", async function () {
      await service.saveLinks([{ externalAccountId: "ACT-CHK", accountId: checkingId }], ["ACT-CHK"]);
      expect(await connectionOf(cardId)).to.include({ external_account_id: "ACT-CC" });
    });

    it("matches shown ids the way it saves them, trimmed", async function () {
      await service.saveLinks([], [" ACT-CC "]);
      expect(await connectionOf(cardId)).to.equal(null);
    });

    it("changes nothing for an empty mapping", async function () {
      await service.saveLinks([], []);
      expect(await connectionOf(checkingId)).to.include({ external_account_id: "ACT-CHK" });
      expect(await connectionOf(cardId)).to.include({ external_account_id: "ACT-CC" });
    });

    it("moves an account off a link the mapping didn't show when it's picked for a shown one", async function () {
      await service.saveLinks([{ externalAccountId: "ACT-NEW", accountId: cardId }], ["ACT-NEW"]);
      expect(await connectionOf(cardId)).to.include({ external_account_id: "ACT-NEW" });
      expect(await connectionOf(checkingId)).to.include({ external_account_id: "ACT-CHK" });
    });

    it("keeps an unchanged link's sync status", async function () {
      await connections.updateStatus(checkingId, { sync_status: "connected", last_synced_at: "2026-10-18 10:00:00" });
      await service.saveLinks([{ externalAccountId: "ACT-CHK", accountId: checkingId }], ["ACT-CHK", "ACT-CC"]);
      expect(await connectionOf(checkingId)).to.include({ sync_status: "connected", last_synced_at: "2026-10-18 10:00:00" });
    });

    for (const [label, links] of [
      ["one fi-fore account mapped twice", (ids) => [
        { externalAccountId: "A", accountId: ids.checkingId },
        { externalAccountId: "B", accountId: ids.checkingId },
      ]],
      ["an account another provider links", (ids) => [{ externalAccountId: "A", accountId: ids.manualId }]],
    ]) {
      it(`rejects ${label} and changes nothing`, async function () {
        let err;
        try {
          await service.saveLinks(links({ checkingId, manualId }), ["A", "B", "ACT-CHK", "ACT-CC"]);
        } catch (e) {
          err = e;
        }
        expect(err).to.have.property("statusCode").within(400, 499);
        expect(await connectionOf(checkingId)).to.include({ external_account_id: "ACT-CHK" });
        expect(await connectionOf(cardId)).to.include({ external_account_id: "ACT-CC" });
      });
    }

    describe("with a new account", function () {
      const newLink = (externalAccountId, name, overrides = {}) => ({
        externalAccountId,
        newAccount: { name, accountType: "credit", bankName: null, ...overrides },
      });

      async function accountNamed(name) {
        return accounts.getAccountByName(name);
      }

      async function banksNamed(name) {
        return dbManager.allAsync("SELECT id FROM banks WHERE LOWER(name) = LOWER(?)", [name]);
      }

      it("creates it with the chosen name and type and links it", async function () {
        const name = `Quicksilver ${accountCounter}`;

        await service.saveLinks([newLink("ACT-NEW", ` ${name} `)], ["ACT-NEW"]);

        const created = await accountNamed(name);
        expect(created).to.include({ name, account_type: "credit", bank_id: null });
        expect(await connectionOf(created.id)).to.include({ provider: "simplefin", external_account_id: "ACT-NEW" });
      });

      it("puts it under the institution's bank, reusing one whose name matches case-insensitively", async function () {
        const bankName = `Capital One ${accountCounter}`;
        const bankId = await container.get("bankService").createBank(bankName, null);

        await service.saveLinks(
          [
            newLink("ACT-A", `Venture ${accountCounter}`, { bankName: bankName.toUpperCase() }),
            newLink("ACT-B", `360 ${accountCounter}`, { bankName, accountType: "cash" }),
          ],
          ["ACT-A", "ACT-B"],
        );

        expect(await accountNamed(`Venture ${accountCounter}`)).to.include({ bank_id: bankId });
        expect(await accountNamed(`360 ${accountCounter}`)).to.include({ bank_id: bankId, account_type: "cash" });
        expect(await banksNamed(bankName)).to.have.length(1);
      });

      it("creates the institution's bank once when none matches", async function () {
        const bankName = `New Bank ${accountCounter}`;

        await service.saveLinks(
          [newLink("ACT-A", `A ${accountCounter}`, { bankName }), newLink("ACT-B", `B ${accountCounter}`, { bankName })],
          ["ACT-A", "ACT-B"],
        );

        const banks = await banksNamed(bankName);
        expect(banks).to.have.length(1);
        expect(await accountNamed(`A ${accountCounter}`)).to.include({ bank_id: Number(banks[0].id) });
        expect(await accountNamed(`B ${accountCounter}`)).to.include({ bank_id: Number(banks[0].id) });
      });

      for (const [label, links, message] of [
        ["a blank name", () => [newLink("ACT-NEW", "  ", { bankName: `Rejected Bank ${accountCounter}` })], "Enter a name"],
        [
          "a name an account already has, in any case",
          () => [newLink("ACT-NEW", `CHECKING ${accountCounter}`, { bankName: `Rejected Bank ${accountCounter}` })],
          "already exists",
        ],
        [
          "two new accounts with the same name",
          () => [
            newLink("ACT-A", `Twin ${accountCounter}`, { bankName: `Rejected Bank ${accountCounter}` }),
            newLink("ACT-B", `twin ${accountCounter}`),
          ],
          "twin",
        ],
        [
          "a type that isn't cash, credit or investment",
          () => [newLink("ACT-NEW", `Odd ${accountCounter}`, { accountType: "loan", bankName: `Rejected Bank ${accountCounter}` })],
          "type",
        ],
      ]) {
        it(`rejects ${label}, creating and linking nothing`, async function () {
          let err;
          try {
            await service.saveLinks(
              [{ externalAccountId: "ACT-CHK", accountId: cardId }, ...links()],
              ["ACT-CHK", "ACT-CC", "ACT-NEW", "ACT-A", "ACT-B"],
            );
          } catch (e) {
            err = e;
          }
          expect(err).to.have.property("statusCode").within(400, 499);
          expect(err.message.toLowerCase()).to.include(message.toLowerCase());
          expect(await banksNamed(`Rejected Bank ${accountCounter}`)).to.have.length(0);
          expect(await accountNamed(`Odd ${accountCounter}`)).to.equal(null);
          expect(await accountNamed(`Twin ${accountCounter}`)).to.equal(null);
          expect(await connectionOf(checkingId)).to.include({ external_account_id: "ACT-CHK" });
          expect(await connectionOf(cardId)).to.include({ external_account_id: "ACT-CC" });
        });
      }

      it("creates nothing when a later write in the save fails", async function () {
        const name = `Rolled Back ${accountCounter}`;
        const bankName = `Rolled Back Bank ${accountCounter}`;
        let err;
        try {
          await service.saveLinks(
            [newLink("ACT-NEW", name, { bankName }), { externalAccountId: "ACT-GONE", accountId: 999999 }],
            ["ACT-NEW", "ACT-GONE"],
          );
        } catch (e) {
          err = e;
        }
        expect(err).to.have.property("statusCode").within(400, 499);
        expect(await accountNamed(name)).to.equal(null);
        expect(await banksNamed(bankName)).to.have.length(0);
      });

      it("reports an account name taken between the check and the write as a conflict", async function () {
        const name = `Raced ${accountCounter}`;
        const original = accounts.getAccountByName;
        accounts.getAccountByName = async () => null;
        await accounts.createAccount(name, "cash");
        let err;
        try {
          await service.saveLinks([newLink("ACT-NEW", name)], ["ACT-NEW"]);
        } catch (e) {
          err = e;
        } finally {
          accounts.getAccountByName = original;
        }
        expect(err).to.have.property("statusCode", 409);
        expect(err.message).to.include("already");
      });
    });
  });

  describe("guessAccountType", function () {
    it("guesses Credit for a negative balance and Cash for zero, positive or missing", function () {
      expect([-0.01, 0, 25, null].map(guessAccountType)).to.deep.equal(["credit", "cash", "cash", "cash"]);
    });

    it("suggests Investment when the account or its bank reads like one, whatever the balance (#1887)", function () {
      const named = (...names) => guessAccountType(180000, ...names);
      expect(named("Fidelity 401(k)")).to.equal("investment");
      expect(named("Rollover IRA")).to.equal("investment");
      expect(named("Roth IRA")).to.equal("investment");
      expect(named("Health Savings Account (HSA)")).to.equal("investment");
      expect(named("Individual Brokerage")).to.equal("investment");
      expect(named("Retirement Savings")).to.equal("investment");
      expect(named("Everyday", "Vanguard Retirement")).to.equal("investment");
    });

    it("keeps Cash for ordinary names, and Credit for a negative balance even beside a hint (#1887)", function () {
      expect(guessAccountType(1200, "Checking")).to.equal("cash");
      expect(guessAccountType(1200, "Spirit Savings", "Irate Bank")).to.equal("cash");
      expect(guessAccountType(-50, "Fidelity 401(k)")).to.equal("credit");
      expect(guessAccountType(null, "Sapphire Card")).to.equal("cash");
    });
  });

  describe("disconnect", function () {
    it("deletes the Access URL and every SimpleFIN link, not other providers'", async function () {
      await service.disconnect();

      expect(await secretStore.get(SIMPLEFIN_SECRET_NAME)).to.equal(null);
      expect(await connectionOf(checkingId)).to.equal(null);
      expect(await connectionOf(cardId)).to.equal(null);
      expect(await connectionOf(manualId)).to.not.equal(null);
    });

    it("forgets the saved sign-in pages with the links (#741)", async function () {
      await dbManager.runAsync("INSERT OR REPLACE INTO provider_connections (provider, external_connection_id, name, org_url) VALUES ('simplefin', 'CON-1', 'First Bank', 'https://www.firstbank.example/')");

      await service.disconnect();

      expect(await dbManager.allAsync("SELECT * FROM provider_connections WHERE provider = 'simplefin'")).to.deep.equal([]);
    });

    it("keeps the Access URL when removing the links fails, so Disconnect can be retried", async function () {
      const failing = Object.create(connections);
      failing.deleteProviderConnections = async () => {
        throw new Error("database is locked");
      };
      service = new SimpleFinSyncService(failing, transactions, secretStore, fetchStub, () => NOW, balanceService, holdingRepository, usage);

      let err;
      try {
        await service.disconnect();
      } catch (e) {
        err = e;
      }

      expect(err).to.be.instanceOf(Error);
      expect(await secretStore.get(SIMPLEFIN_SECRET_NAME)).to.equal(ACCESS_URL);
    });
  });

  describe("never exposes the Access URL", function () {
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

    it("in logs, stored errors or results, across every failure", async function () {
      const failures = [
        () => json(403, ACCESS_URL),
        () => json(402, ACCESS_URL),
        () => json(500, ACCESS_URL),
        () => json(200, `garbage ${ACCESS_URL}`),
        () => {
          throw new TypeError(`connect ECONNREFUSED ${ACCESS_URL}`);
        },
        () => json(200, accountSet({ errlist: [{ code: "gen", msg: "plain message" }], checking: [txn("Z", "2026-10-01", "-1.00", "x")] })),
      ];
      const seen = [];
      for (const failure of failures) {
        respond = failure;
        seen.push(util.inspect(await service.sync(), { depth: 5 }));
        for (const id of [checkingId, cardId]) seen.push(String((await connectionOf(id)).last_error));
      }
      const everything = [...logged, ...seen].join("\n");
      expect(everything).not.to.contain("pass456");
      expect(everything).not.to.contain("user123");
      expect(everything).not.to.contain(Buffer.from("user123:pass456").toString("base64"));
    });

    it("keeps it out of the service's own inspection", function () {
      expect(util.inspect(service, { depth: 5, showHidden: true })).not.to.contain("pass456");
    });
  });
  describe("local-day dates (#1890)", function () {
    pinTimezone("America/Los_Angeles");

    const evening = () => ({ ...txn("EVE", "2026-11-01", "-20.00", "DINNER"), transacted_at: at("2026-11-01T03:00:00Z") });

    it("books an evening charge on its local day", async function () {
      respond = () => json(200, accountSet({ checking: [evening()] }));
      await service.sync();
      expect((await rows(`Checking ${accountCounter}`)).map((r) => r.date)).to.deep.equal(["2026-10-31"]);
    });

    it("re-syncing a row already stored under its UTC day neither duplicates it nor moves it", async function () {
      respond = () => json(200, accountSet({ checking: [evening()] }));
      await service.sync();
      await dbManager.runAsync("UPDATE transactions SET date = '2026-11-01' WHERE external_id = 'EVE'");
      await dbManager.runAsync("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 09:00:00', last_attempted_at = '2026-10-18 09:00:00'");

      const second = await service.sync();

      expect(await rows(`Checking ${accountCounter}`)).to.deep.equal([
        { date: "2026-11-01", description: "DINNER", amount: -20, external_id: "EVE" },
      ]);
      expect(second.accounts.find((a) => a.accountId === checkingId)).to.include({ imported: 0, duplicates: 1 });
    });
  });

  describe("SimpleFIN accounts not linked here (#2475)", function () {
    const REVIEWED = "simplefin_reviewed_accounts";
    const UNLINKED = "simplefin_unlinked_accounts";
    let preferences;
    let tracked;

    const withAccounts = (...extra) => () => {
      const set = accountSet();
      set.accounts.push(...extra.map((id) => ({ id, name: id, currency: "USD", balance: "0", transactions: [] })));
      return json(200, set);
    };
    const linkBoth = () => [
      { externalAccountId: "ACT-CHK", accountId: checkingId },
      { externalAccountId: "ACT-CC", accountId: cardId },
    ];

    beforeEach(async function () {
      preferences = container.get("userPreferenceService");
      await preferences.clearPreference(REVIEWED);
      await preferences.clearPreference(UNLINKED);
      tracked = new SimpleFinSyncService(connections, transactions, secretStore, fetchStub, () => NOW, balanceService, holdingRepository, usage, preferences);
    });

    it("counts an account a sync returns that no link holds and no mapping showed, until the mapping is saved with it", async function () {
      await tracked.saveLinks(linkBoth(), ["ACT-CHK", "ACT-CC", "ACT-SKIPPED"]);
      respond = withAccounts("ACT-SKIPPED", "ACT-NEW");
      await tracked.sync();
      expect(await tracked.getUnlinkedCount()).to.equal(1);

      await tracked.saveLinks(linkBoth(), ["ACT-CHK", "ACT-CC", "ACT-SKIPPED", "ACT-NEW"]);
      expect(await tracked.getUnlinkedCount()).to.equal(0);
    });

    it("a household linked before this was tracked starts from what SimpleFIN returns, so only later accounts count", async function () {
      respond = withAccounts("ACT-OLD");
      await tracked.sync();
      expect(await tracked.getUnlinkedCount()).to.equal(0);

      await pastSyncWindow();
      respond = withAccounts("ACT-OLD", "ACT-NEW");
      await tracked.sync();
      expect(await tracked.getUnlinkedCount()).to.equal(1);
    });

    it("a closed account's link still counts as linked", async function () {
      await tracked.saveLinks(linkBoth(), ["ACT-CHK", "ACT-CC"]);
      const closedId = await accounts.createAccount(`Closed ${accountCounter}`, "cash");
      await connections.createConnection(closedId, "simplefin", "ACT-CLOSED");
      await dbManager.runAsync("UPDATE accounts SET closed_on = '2026-09-01' WHERE id = ?", [closedId]);
      respond = withAccounts("ACT-CLOSED");
      await tracked.sync();
      expect(await tracked.getUnlinkedCount()).to.equal(0);
    });

    it("a sync that pulled fine still succeeds when the count can't be kept", async function () {
      const broken = { getPreference: async () => { throw new Error("disk full"); }, setPreference: async () => { throw new Error("disk full"); }, clearPreference: async () => {} };
      const service = new SimpleFinSyncService(connections, transactions, secretStore, fetchStub, () => NOW, balanceService, holdingRepository, usage, broken);
      respond = withAccounts("ACT-NEW");
      const result = await service.sync();
      expect(result.accounts.map((a) => a.status)).to.not.include("error");
      const listed = await connections.getAll();
      expect(listed.filter((c) => c.sync_status === "error")).to.have.length(0);
    });

    it("Disconnect forgets the count", async function () {
      await tracked.saveLinks(linkBoth(), ["ACT-CHK", "ACT-CC"]);
      respond = withAccounts("ACT-NEW");
      await tracked.sync();
      await tracked.disconnect();
      expect(await tracked.getUnlinkedCount()).to.equal(0);
    });

    it("without a preference store counts nothing", async function () {
      expect(await service.getUnlinkedCount()).to.equal(0);
    });
  });
});
