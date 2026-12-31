const fs = require("fs");
const sinon = require("sinon");
const { expect } = require("chai");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("CheckInService.getCheckIn", () => {
  pinTimezone("America/Los_Angeles");

  let dbManager;
  let dbPath;
  let service;

  const run = (sql, params = []) => dbManager.runAsync(sql, params);

  async function addTx(date, createdAt, extra = {}) {
    const id = await run(
      `INSERT INTO transactions (date, account_id, description, amount, category, created_at, reviewed, reviewed_date)
       VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, ?, 'Groceries', ?, ?, ?) RETURNING id`,
      [
        date,
        extra.description || `tx ${date}`,
        extra.amount ?? -20,
        createdAt,
        extra.reviewedDate ? 1 : 0,
        extra.reviewedDate || null,
      ],
    );
    return id;
  }

  async function lastTxId() {
    const rows = await dbManager.allAsync(
      "SELECT MAX(id) AS id FROM transactions",
    );
    return rows[0].id;
  }

  async function addForecast(category, amount, month) {
    await run(
      `INSERT INTO forecasts (category, amount, frequency, forecast_type, target_month)
       VALUES (?, ?, 'once', 'transaction', ?)`,
      [category, amount, month],
    );
    const rows = await dbManager.allAsync(
      "SELECT MAX(id) AS id FROM forecasts",
    );
    return rows[0].id;
  }

  async function addMatch(forecastId, txId, matchType, createdAt, month) {
    await run(
      `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, created_at, forecast_month)
       VALUES (?, ?, ?, ?, ?)`,
      [forecastId, txId, matchType, createdAt, month],
    );
  }

  before(async () => {
    dbPath = getTestDatabasePath("check-in-service");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    service = ServiceContainer.forDatabase(dbManager).get("checkInService");
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  beforeEach(async () => {
    await run("DELETE FROM reconciliation_matches");
    await run("DELETE FROM forecast_reviews");
    await run("DELETE FROM forecasts");
    await run("DELETE FROM transactions");
    await run("DELETE FROM accounts");
    await run(
      "INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')",
    );
  });

  it("returns zeros and nulls when there is no data", async () => {
    expect(await service.getCheckIn()).to.deep.equal({
      lastReconciledAt: null,
      lastImportedAt: null,
      newCount: 0,
      matchedCount: 0,
      attentionCount: 0,
      reviewedCount: 0,
      attentionMonths: [],
    });
  });

  it("reports the latest import so the strip can tell no data from nothing new (#502)", async () => {
    await addTx("2026-10-01", "2026-10-02 10:00:00");
    await addTx("2026-10-03", "2026-10-05 08:30:00");
    const { lastImportedAt } = await service.getCheckIn();
    expect(lastImportedAt).to.equal("2026-10-05 08:30:00");
  });

  describe("sync age (#744), read by the sync box (#2341)", () => {
    async function insertAccount(name) {
      await run("INSERT INTO accounts (name, account_type) VALUES (?, 'cash')", [name]);
      const row = await dbManager.getAsync("SELECT id FROM accounts WHERE name = ?", [name]);
      return row.id;
    }

    async function linkAccount(extra = {}) {
      const id = await insertAccount(extra.name || "Bank Checking");
      await run(
        `INSERT INTO bank_live_connections
           (account_id, provider, external_account_id, sync_status, last_synced_at, last_attempted_at)
         VALUES (?, 'simplefin', ?, ?, ?, ?)`,
        [
          id,
          extra.externalId || "ACT-1",
          extra.syncStatus || "connected",
          extra.lastSyncedAt || null,
          extra.lastAttemptedAt || null,
        ],
      );
    }

    // No SimpleFIN token in the test DB, so the household is not connected.
    it("reports no sync for a household without a SimpleFIN link", async () => {
      const { lastSyncedAt, lastSyncFailed } = await service.getSyncStatus();
      expect(lastSyncedAt).to.equal(null);
      expect(lastSyncFailed).to.equal(false);
    });

    it("keeps the last success's time when a later attempt failed", async () => {
      await linkAccount({
        syncStatus: "error",
        lastSyncedAt: "2026-10-20 10:00:00",
        lastAttemptedAt: "2026-10-21 10:00:00",
      });
      const { lastSyncedAt, lastSyncFailed } = await service.getSyncStatus();
      expect(lastSyncedAt).to.equal("2026-10-20 10:00:00");
      expect(lastSyncFailed).to.equal(true);
    });

    it("does not mark a failure when the newest attempt succeeded", async () => {
      await linkAccount({
        lastSyncedAt: "2026-10-21 10:00:00",
        lastAttemptedAt: "2026-10-21 10:00:00",
      });
      const { lastSyncFailed } = await service.getSyncStatus();
      expect(lastSyncFailed).to.equal(false);
    });

    it("reads a success's same-instant attempt as a success, not a failure", async () => {
      // The sync service writes both columns together on success; only a failure moves the attempt alone.
      const clock = sinon.useFakeTimers({ now: new Date("2026-10-21T03:00:00Z"), toFake: ["Date"], shouldClearNativeTimers: true });
      try {
        await linkAccount({
          syncStatus: "error",
          lastSyncedAt: "2026-10-21 02:00:00",
          lastAttemptedAt: "2026-10-21 02:00:00",
        });
        const fresh = ServiceContainer.forDatabase(dbManager).get("checkInService");
        const { lastSyncFailed, banks } = await fresh.getSyncStatus();
        expect(lastSyncFailed).to.equal(false);
        expect(banks[0].stale).to.equal(false);
      } finally {
        clock.restore();
      }
    });

    it("has no age when every attempt failed and nothing ever synced", async () => {
      await linkAccount({
        syncStatus: "error",
        lastAttemptedAt: "2026-10-21 10:00:00",
      });
      const { lastSyncedAt, lastSyncFailed } = await service.getSyncStatus();
      expect(lastSyncedAt).to.equal(null);
      expect(lastSyncFailed).to.equal(true);
    });

    it("reads the newest success across accounts, and counts the batch's next sync", async () => {
      // Pinned: the window is measured against the real clock otherwise.
      const clock = sinon.useFakeTimers({
        now: new Date("2026-10-21T15:00:00Z"),
        toFake: ["Date"],
        shouldClearNativeTimers: true,
      });
      try {
        await linkAccount({ name: "A", externalId: "A", lastSyncedAt: "2026-10-21 10:00:00", lastAttemptedAt: "2026-10-21 10:00:00" });
        await linkAccount({ name: "B", externalId: "B", lastSyncedAt: "2026-10-21 12:00:00", lastAttemptedAt: "2026-10-21 12:00:00" });
        // A fresh container resolves its clock inside the pinned time.
        const pinned = ServiceContainer.forDatabase(dbManager).get("checkInService");
        const { lastSyncedAt, hoursUntilNextSync: hours } = await pinned.getSyncStatus();
        expect(lastSyncedAt).to.equal("2026-10-21 12:00:00");
        // Inside the 8-hour window, but Sync now is the user's call: only the request guard holds it (#2441).
        expect(hours).to.equal(0);
      } finally {
        clock.restore();
      }
    });

    it("holds the next sync for the request guard, counted to when it opens (#2441)", async () => {
      const now = new Date("2026-10-21T15:00:00Z");
      const clock = sinon.useFakeTimers({ now, toFake: ["Date"], shouldClearNativeTimers: true });
      try {
        await run("DELETE FROM simplefin_requests");
        await linkAccount({ name: "A", externalId: "A", lastSyncedAt: "2026-10-21 10:00:00", lastAttemptedAt: "2026-10-21 10:00:00" });
        const container = ServiceContainer.forDatabase(dbManager);
        const usage = container.get("simpleFinUsageService");
        for (let i = 0; i < 24; i++) await usage.record("sync", { status: 200, warned: false }, new Date(now.getTime() - 5 * 60 * 60 * 1000));

        expect((await container.get("checkInService").getSyncStatus()).hoursUntilNextSync).to.equal(19);
      } finally {
        await run("DELETE FROM simplefin_requests");
        clock.restore();
      }
    });

    it("is stale past the threshold, measured on the real clock", async () => {
      const clock = sinon.useFakeTimers({ now: new Date("2026-10-22T15:00:00Z"), toFake: ["Date"], shouldClearNativeTimers: true });
      try {
        await linkAccount({ lastSyncedAt: "2026-10-21 10:00:00", lastAttemptedAt: "2026-10-21 10:00:00" });
        const fresh = ServiceContainer.forDatabase(dbManager).get("checkInService");
        expect((await fresh.getSyncStatus()).banks[0].stale).to.equal(false);

        await run("UPDATE bank_live_connections SET last_synced_at = '2026-10-18 10:00:00', last_attempted_at = '2026-10-18 10:00:00'");
        const stale = ServiceContainer.forDatabase(dbManager).get("checkInService");
        expect((await stale.getSyncStatus()).banks[0].stale).to.equal(true);
      } finally {
        clock.restore();
      }
    });

    it("ignores another provider's links", async () => {
      const id = await insertAccount("Other");
      await run(
        `INSERT INTO bank_live_connections (account_id, provider, external_account_id, last_synced_at, last_attempted_at)
         VALUES (?, 'other', 'X', '2026-10-21 10:00:00', '2026-10-21 10:00:00')`,
        [id],
      );
      expect((await service.getSyncStatus()).lastSyncedAt).to.equal(null);
    });
  });

  describe("getSyncStatus: the sidebar's sync box (#2341)", () => {
    async function link(name, extra = {}) {
      await run("INSERT INTO accounts (name, account_type, closed_on) VALUES (?, 'cash', ?)", [name, extra.closedOn || null]);
      const { id } = await dbManager.getAsync("SELECT id FROM accounts WHERE name = ?", [name]);
      await run(
        `INSERT INTO bank_live_connections
           (account_id, provider, external_account_id, external_connection_id, sync_status, last_synced_at, last_attempted_at)
         VALUES (?, ?, ?, ?, 'connected', ?, ?)`,
        [id, extra.provider || "simplefin", `ACT-${name}`, extra.connection || null, extra.syncedAt || null, extra.attemptedAt || extra.syncedAt || null],
      );
    }

    async function pinnedStatus(now) {
      const clock = sinon.useFakeTimers({ now: new Date(now), toFake: ["Date"], shouldClearNativeTimers: true });
      try {
        return await ServiceContainer.forDatabase(dbManager).get("checkInService").getSyncStatus();
      } finally {
        clock.restore();
      }
    }

    beforeEach(async () => {
      await run("DELETE FROM provider_connections");
    });

    it("has no banks and the latest import for a household without a SimpleFIN link", async () => {
      await addTx("2026-10-01", "2026-10-05 08:30:00");
      const status = await service.getSyncStatus();
      expect(status.banks).to.deep.equal([]);
      expect(status.lastImportedAt).to.equal("2026-10-05 08:30:00");
      expect(status.lastSyncedAt).to.equal(null);
      expect(status.hoursUntilNextSync).to.equal(0);
    });

    it("names one bank per login, from the provider's name, and flags the one behind", async () => {
      await run(
        `INSERT INTO provider_connections (provider, external_connection_id, name) VALUES
         ('simplefin', 'CON-chase', 'Chase'), ('simplefin', 'CON-amex', 'Amex')`,
      );
      await link("Chase Checking", { connection: "CON-chase", syncedAt: "2026-10-22 12:00:00" });
      await link("Chase Savings", { connection: "CON-chase", syncedAt: "2026-10-22 12:00:00" });
      await link("Amex Gold", { connection: "CON-amex", syncedAt: "2026-10-16 12:00:00" });

      const status = await pinnedStatus("2026-10-22T15:00:00Z");
      expect(status.banks).to.deep.equal([
        { name: "Amex", accountNames: ["Amex Gold"], lastSyncedAt: "2026-10-16 12:00:00", failed: false, stale: true, pending: false },
        { name: "Chase", accountNames: ["Chase Checking", "Chase Savings"], lastSyncedAt: "2026-10-22 12:00:00", failed: false, stale: false, pending: false },
      ]);
      expect(status.lastSyncedAt).to.equal("2026-10-22 12:00:00");
      expect(status.currentCount).to.equal(1);
      expect(status.currentSyncedAt).to.equal("2026-10-22 12:00:00");
    });

    it("lists each login's open accounts by name, so two logins at one bank can be told apart (#2369)", async () => {
      await run(
        `INSERT INTO provider_connections (provider, external_connection_id, name) VALUES
         ('simplefin', 'CON-1', 'Chase'), ('simplefin', 'CON-2', 'Chase')`,
      );
      await link("Personal Checking", { connection: "CON-1", syncedAt: "2026-10-22 12:00:00" });
      await link("Business Checking", { connection: "CON-2", syncedAt: "2026-10-22 12:00:00" });
      await link("Business Card", { connection: "CON-2", syncedAt: "2026-10-22 12:00:00" });
      await link("Closed Biz", { connection: "CON-2", syncedAt: "2026-10-22 12:00:00", closedOn: "2026-10-01" });

      const banks = (await pinnedStatus("2026-10-22T15:00:00Z")).banks;
      expect(banks.map((b) => b.accountNames)).to.deep.equal([["Business Card", "Business Checking"], ["Personal Checking"]]);
    });

    it("ages a bank by its oldest account, so one account left behind flags it", async () => {
      await link("Card A", { connection: "CON-1", syncedAt: "2026-10-22 12:00:00" });
      await link("Card B", { connection: "CON-1", syncedAt: "2026-10-15 12:00:00" });

      const [bank] = (await pinnedStatus("2026-10-22T15:00:00Z")).banks;
      expect(bank).to.deep.equal({ name: "Card A", accountNames: ["Card A", "Card B"], lastSyncedAt: "2026-10-15 12:00:00", failed: false, stale: true, pending: false });
    });

    it("marks a bank whose newest attempt failed, and names a link without a login by its account", async () => {
      await link("Old Bank", { syncedAt: "2026-10-21 10:00:00", attemptedAt: "2026-10-22 10:00:00" });

      const status = await pinnedStatus("2026-10-22T15:00:00Z");
      expect(status.banks).to.deep.equal([
        { name: "Old Bank", accountNames: ["Old Bank"], lastSyncedAt: "2026-10-21 10:00:00", failed: true, stale: true, pending: false },
      ]);
    });

    it("marks a login with an account that never synced as pending, not current", async () => {
      await link("Card A", { connection: "CON-1", syncedAt: "2026-10-22 12:00:00" });
      await link("Card B", { connection: "CON-1" });

      const status = await pinnedStatus("2026-10-22T15:00:00Z");
      expect(status.banks).to.deep.equal([{ name: "Card A", accountNames: ["Card A", "Card B"], lastSyncedAt: "2026-10-22 12:00:00", failed: false, stale: false, pending: true }]);
      expect(status.currentCount).to.equal(0);
      expect(status.currentSyncedAt).to.equal(null);
    });

    it("still ages a pending login by the accounts that did sync, so old data shows as behind", async () => {
      await link("Card A", { connection: "CON-1", syncedAt: "2026-10-12 12:00:00" });
      await link("Card B", { connection: "CON-1" });

      const [bank] = (await pinnedStatus("2026-10-22T15:00:00Z")).banks;
      expect(bank).to.include({ lastSyncedAt: "2026-10-12 12:00:00", stale: true, pending: true });
    });

    it("ages the headline by the oldest current bank, compared as instants", async () => {
      await link("A", { connection: "CON-1", syncedAt: "2026-10-22 09:00:00" });
      await link("B", { connection: "CON-2", syncedAt: "2026-10-22T08:00:00.000Z" });

      const status = await pinnedStatus("2026-10-22T15:00:00Z");
      expect(status.currentCount).to.equal(2);
      expect(status.currentSyncedAt).to.equal("2026-10-22T08:00:00.000Z");
    });

    it("leaves the import age out for a linked household, whose age is the sync's", async () => {
      await addTx("2026-10-01", "2026-10-05 08:30:00");
      await link("A", { connection: "CON-1", syncedAt: "2026-10-22 09:00:00" });
      expect((await pinnedStatus("2026-10-22T15:00:00Z")).lastImportedAt).to.equal(null);
    });

    it("takes the headline sync and the next-sync wait from open accounts only", async () => {
      await link("Open", { connection: "CON-1", syncedAt: "2026-10-19 12:00:00" });
      await link("Closed", { connection: "CON-2", syncedAt: "2026-10-22 13:00:00", closedOn: "2026-10-22" });

      const status = await pinnedStatus("2026-10-22T15:00:00Z");
      expect(status.lastSyncedAt).to.equal("2026-10-19 12:00:00");
      expect(status.hoursUntilNextSync).to.equal(0);
      expect(status).to.not.have.property("syncStale");
    });

    it("leaves out closed accounts and another provider's links", async () => {
      await link("Open", { connection: "CON-1", syncedAt: "2026-10-22 12:00:00" });
      await link("Closed", { connection: "CON-2", syncedAt: "2026-09-01 12:00:00", closedOn: "2026-09-02" });
      await link("Other", { provider: "other", connection: "CON-3", syncedAt: "2026-09-01 12:00:00" });

      const status = await pinnedStatus("2026-10-22T15:00:00Z");
      expect(status.banks.map((b) => b.name)).to.deep.equal(["Open"]);
    });
  });

  describe("lastReconciledAt", () => {
    it("is null when only auto matches exist", async () => {
      await addTx("2026-10-01", "2026-10-02 10:00:00");
      const f = await addForecast("Groceries", -20, "2026-10");
      await addMatch(
        f,
        await lastTxId(),
        "auto",
        "2026-10-05 10:00:00",
        "2026-10",
      );
      expect((await service.getCheckIn()).lastReconciledAt).to.equal(null);
    });

    it("is the max of manual/suggested matches, transaction reviews and forecast reviews", async () => {
      await addTx("2026-10-01", "2026-10-02 10:00:00");
      const f = await addForecast("Groceries", -20, "2026-10");
      const t = await lastTxId();
      await addMatch(f, t, "manual", "2026-10-03 09:00:00", "2026-10");
      await addTx("2026-10-02", "2026-10-02 10:00:00", {
        reviewedDate: "2026-10-04 09:00:00",
      });
      const f2 = await addForecast("Rent", -900, "2026-10");
      await run(
        "INSERT INTO forecast_reviews (forecast_id, month, occurrence_month, reviewed_date) VALUES (?, '2026-10', '2026-10', '2026-10-06 09:00:00')",
        [f2],
      );
      await addMatch(f2, t, "auto", "2026-10-09 09:00:00", "2026-10");

      const { lastReconciledAt } = await service.getCheckIn();
      expect(lastReconciledAt).to.equal("2026-10-06 09:00:00");
    });

    it("moves back when the latest action is undone", async () => {
      await addTx("2026-10-01", "2026-10-02 10:00:00");
      const f = await addForecast("Groceries", -20, "2026-10");
      const t = await lastTxId();
      await addMatch(f, t, "manual", "2026-10-03 09:00:00", "2026-10");
      await run(
        "UPDATE transactions SET reviewed = 1, reviewed_date = '2026-10-08 09:00:00' WHERE id = ?",
        [t],
      );
      await run(
        "UPDATE transactions SET reviewed = 0, reviewed_date = NULL WHERE id = ?",
        [t],
      );
      const { lastReconciledAt } = await service.getCheckIn();
      expect(lastReconciledAt).to.equal("2026-10-03 09:00:00");
    });
  });

  describe("window for newCount", () => {
    it("with no action before the latest import, counts everything inside the clamp", async () => {
      await addTx("2026-10-01", "2026-10-10 10:00:00");
      await addTx("2026-10-02", "2026-10-10 10:00:00");
      const r = await service.getCheckIn();
      expect(r.newCount).to.equal(2);
      expect(r.attentionCount).to.equal(2);
    });

    it("does not shrink when actions happen after the latest import", async () => {
      await addTx("2026-10-01", "2026-10-10 10:00:00");
      await addTx("2026-10-02", "2026-10-10 10:00:00");
      const f = await addForecast("Groceries", -20, "2026-10");
      await addMatch(
        f,
        await lastTxId(),
        "manual",
        "2026-10-11 10:00:00",
        "2026-10",
      );
      const r = await service.getCheckIn();
      expect(r.newCount).to.equal(2);
      expect(r.matchedCount).to.equal(1);
      expect(r.attentionCount).to.equal(1);
    });

    it("starts after the latest action that precedes the latest import", async () => {
      await addTx("2026-10-01", "2026-10-02 10:00:00");
      const old = await lastTxId();
      const f = await addForecast("Groceries", -20, "2026-10");
      await addMatch(f, old, "manual", "2026-10-05 10:00:00", "2026-10");
      await addTx("2026-10-06", "2026-10-07 10:00:00");
      await addTx("2026-10-07", "2026-10-07 10:00:00");
      const r = await service.getCheckIn();
      expect(r.newCount).to.equal(2);
    });

    it("clamps the window to the first day of the month two months before the latest import", async () => {
      await addTx("2026-06-15", "2026-07-31 10:00:00"); // before 2026-08-01 clamp
      await addTx("2026-08-10", "2026-08-12 10:00:00");
      await addTx("2026-10-05", "2026-10-10 10:00:00");
      const r = await service.getCheckIn();
      expect(r.newCount).to.equal(2);
      expect(r.attentionMonths[0]).to.equal("2026-08");
    });

    it("derives the clamp month in UTC, not the machine zone", async () => {
      // Import at 2026-10-01 03:00Z is still Sep 30 in Los Angeles; the clamp is 2026-08-01Z.
      await addTx("2026-07-20", "2026-07-25 10:00:00");
      await addTx("2026-08-05", "2026-08-02 10:00:00");
      await addTx("2026-10-01", "2026-10-01 03:00:00");
      expect((await service.getCheckIn()).newCount).to.equal(2);
    });

    it("compares timestamps as UTC, not local time", async () => {
      // Import at 2026-10-10 03:00Z is 2026-10-09 20:00 in Los Angeles.
      // The action at 2026-10-10 02:00Z precedes it only when both are read as UTC.
      await addTx("2026-10-01", "2026-10-01 10:00:00");
      const first = await lastTxId();
      const f = await addForecast("Groceries", -20, "2026-10");
      await addMatch(f, first, "manual", "2026-10-10 02:00:00", "2026-10");
      await addTx("2026-10-09", "2026-10-10 03:00:00");
      expect((await service.getCheckIn()).newCount).to.equal(1);
    });
  });

  describe("buckets and counts", () => {
    it("buckets transactions by their own date month and sums the use case per month", async () => {
      await addTx("2026-09-30", "2026-10-10 10:00:00");
      await addTx("2026-10-01", "2026-10-10 10:00:00");
      await addTx("2026-10-02", "2026-10-10 10:00:00");
      const r = await service.getCheckIn();
      expect(r.newCount).to.equal(3);
      expect(r.attentionCount).to.equal(3);
      expect(r.attentionMonths[0]).to.equal("2026-09");
    });

    it("splits new into matched, needing a look and reviewed, and they add up", async () => {
      await addTx("2026-10-01", "2026-10-10 10:00:00");
      const matchedTx = await lastTxId();
      await addTx("2026-10-02", "2026-10-10 10:00:00");
      await addTx("2026-10-03", "2026-10-10 10:00:00", {
        reviewedDate: "2026-10-11 10:00:00",
      });
      await addTx("2026-10-04", "2026-10-10 10:00:00");
      const f = await addForecast("Groceries", -20, "2026-10");
      await addMatch(
        f,
        matchedTx,
        "suggested",
        "2026-10-11 10:00:00",
        "2026-10",
      );

      const r = await service.getCheckIn();
      expect(r.newCount).to.equal(4);
      expect(r.matchedCount).to.equal(1);
      expect(r.attentionCount).to.equal(2);
      expect(r.reviewedCount).to.equal(1);
      expect(r.newCount).to.equal(
        r.matchedCount + r.attentionCount + r.reviewedCount,
      );
    });

    it("counts only windowed transactions, not older ones in the same month", async () => {
      await addTx("2026-10-01", "2026-10-02 10:00:00");
      const old = await lastTxId();
      const f = await addForecast("Groceries", -20, "2026-10");
      await addMatch(f, old, "manual", "2026-10-03 10:00:00", "2026-10");
      await addTx("2026-10-04", "2026-10-05 10:00:00");
      const r = await service.getCheckIn();
      expect(r.newCount).to.equal(1);
      expect(r.matchedCount).to.equal(0);
      expect(r.attentionCount).to.equal(1);
    });

    it("lists every month new rows left to review, oldest first, for Home's Needs you (#2381)", async () => {
      await addTx("2026-08-10", "2026-10-10 10:00:00");
      await addTx("2026-09-10", "2026-10-10 10:00:00");
      const matched = await lastTxId();
      const f = await addForecast("Groceries", -20, "2026-09");
      await addMatch(f, matched, "manual", "2026-10-11 10:00:00", "2026-09");
      await addTx("2026-10-04", "2026-10-10 10:00:00");
      const r = await service.getCheckIn();
      expect(r.attentionMonths).to.deep.equal(["2026-08", "2026-10"]);
    });

    it("lists no attention months when nothing needs attention", async () => {
      await addTx("2026-10-01", "2026-10-10 10:00:00");
      const t = await lastTxId();
      const f = await addForecast("Groceries", -20, "2026-10");
      await addMatch(f, t, "manual", "2026-10-11 10:00:00", "2026-10");
      const r = await service.getCheckIn();
      expect(r.attentionCount).to.equal(0);
      expect(r.attentionMonths).to.deep.equal([]);
    });
  });

  describe("Home counts Needs review as Days does (#2355, #2381)", () => {
    const { countNeedsReview } = require("../dist/views/reconciliation/sections");

    async function daysCount(month) {
      const container = ServiceContainer.forDatabase(dbManager);
      const reconciliationService = container.get("reconciliationService");
      const r = await reconciliationService.getMonthlyReconciliation(month);
      const suggestions = await reconciliationService.generateShownMatchSuggestions(month, undefined, r);
      const offAmount = await container.get("surpriseService").getOffAmount(r);
      return countNeedsReview(r.unmatched_forecasts, r.unmatched_transactions, suggestions, offAmount, r.transfer_suggestions, true);
    }

    it("counts a suggested pair and a suggested transfer once each, like the heading", async () => {
      await run("INSERT INTO accounts (name, account_type) VALUES ('PayPal', 'cash')");
      const paypal = (await dbManager.allAsync("SELECT id FROM accounts WHERE name = 'PayPal'"))[0].id;
      await addTx("2026-10-02", "2026-10-10 10:00:00", { description: "Supermarket" });
      await addForecast("Groceries", -20, "2026-10");
      await addTx("2026-10-09", "2026-10-10 10:00:00", { description: "To PayPal", amount: -50 });
      await addTx("2026-10-09", "2026-10-10 10:00:00", { description: "From bank", amount: 50 });
      const into = await lastTxId();
      await run("UPDATE transactions SET account_id = ? WHERE id = ?", [paypal, into]);
      await addTx("2026-10-11", "2026-10-10 10:00:00", { description: "Mystery", amount: -333 });
      await addForecast("Rent", -1500, "2026-10");

      const home = await ServiceContainer.forDatabase(dbManager).get("daysPageService").countReview("2026-10");

      expect(await daysCount("2026-10")).to.equal(3);
      expect(home).to.equal(await daysCount("2026-10"));
    });
  });
});
