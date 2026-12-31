const { expect } = require("chai");
const { pinTimezone } = require("../helpers/pinTimezone");
const { renderHistoryRange } = require("../../dist/views/components/HistoryRange");
const { generateImportResult } = require("../../dist/views/ImportResultView");
const { generateImportHubView } = require("../../dist/views/ImportHubView");
const { renderImportCheck, describeCheck } = require("../../dist/views/import/ImportRowsStep");
const { generateLiveConnectionsContent } = require("../../dist/views/LiveConnectionsView");
const { renderAccountsView: generateAccountsView } = require("../helpers/accountsView");

// #1113: how far back each account goes, and the way to take it further.
describe("history range (#1113)", () => {
  pinTimezone("America/New_York");
  const NOW = new Date(2026, 10, 9, 12);

  describe("renderHistoryRange", () => {
    it("names the earliest month and reads today when the account is current", () => {
      const html = renderHistoryRange(7, { earliest: "2026-03-14", latest: "2026-11-02" }, { now: NOW });

      expect(html).to.include('data-testid="account-history-range-7"');
      expect(html).to.include("History: Mar 2026 → today");
    });

    it("names the latest month when the account stopped before this month", () => {
      const html = renderHistoryRange(7, { earliest: "2025-01-03", latest: "2026-02-27" }, { now: NOW });

      expect(html).to.include("History: Jan 2025 → Feb 2026");
    });

    it("links Add older history to the CSV import with the account set", () => {
      const html = renderHistoryRange(7, { earliest: "2026-03-14", latest: "2026-11-02" }, { now: NOW });

      expect(html).to.match(/<a [^>]*href="\/api\/import\?option=csv&amp;account=7"[^>]*data-testid="account-add-history-7"[^>]*>Add older history<\/a>/);
    });

    it("keeps the Import window's flag on the link", () => {
      const html = renderHistoryRange(7, { earliest: "2026-03-14", latest: "2026-11-02" }, { now: NOW, standalone: true });

      expect(html).to.include('href="/api/import?standalone=true&amp;option=csv&amp;account=7"');
    });

    it("says there are no transactions yet and offers no button for an empty account", () => {
      const html = renderHistoryRange(7, undefined, { now: NOW });

      expect(html).to.include("No transactions yet");
      expect(html).not.to.include("account-add-history");
    });
  });

  it("shows the range on each Live Connections row", () => {
    const html = generateLiveConnectionsContent({
      connected: true,
      now: NOW,
      connections: [{ id: 1, account_id: 3, provider: "simplefin", external_account_id: "A", sync_status: "connected", last_synced_at: null, last_error: null, account_name: "Checking", bank_name: null }],
      historyRanges: { 3: { earliest: "2026-03-14", latest: "2026-11-02" } },
    });

    expect(html).to.include('data-testid="account-history-range-3"');
    expect(html).to.include('data-testid="account-add-history-3"');
  });

  it("shows the range on an Accounts cash row and Import older history in its menu (#2469)", () => {
    const html = generateAccountsView({
      accounts: [{ id: 4, name: "Checking", account_type: "cash", transaction_count: 3 }],
      historyRanges: { 4: { earliest: "2026-03-14", latest: "2026-11-02" } },
      today: "2026-11-20",
    });

    expect(html).to.match(/data-testid="account-history-range-4"[^>]*>Mar 2026 → today</);
    expect(html).to.include('data-testid="account-add-history-4"');
  });

  describe("Import opened for older history", () => {
    const view = (extra = {}) =>
      generateImportHubView({
        accounts: [
          { id: 1, name: "Checking", account_type: "cash" },
          { id: 4, name: "Visa", account_type: "credit" },
        ],
        ...extra,
      });

    it("answers the account and says what range to download", () => {
      const html = view({ history: { accountId: 4, earliest: "2026-03-14" } });

      expect(html).to.include('<input type="hidden" name="accountId" value="4" />');
      expect(html).to.include('<input type="hidden" name="historyAccountId" value="4" />');
      expect(html).to.include('data-testid="import-history-hint"');
      expect(html).to.include("Download from your bank from any date up to Mar 13, 2026. Overlap is skipped.");
    });

    it("shows no hint on a plain import", () => {
      expect(view()).not.to.include("import-history-hint");
    });
  });

  const summary = { newCount: 2, duplicateCount: 0, invalidCount: 0, assignCount: 0, historyCount: 1, needsCategoryCount: 0, accounts: ["Visa"], newCategories: [] };

  it("tags preview rows that import as history", () => {
    const html = renderImportCheck({
      flow: { sessionId: "csv-1", filename: "visa.csv", asked: ["file", "rows"] },
      answered: ["file", "accounts", "columns"],
      summary,
      transactions: [
        { row: 2, date: "2026-01-02", description: "Old", amount: -3, account: "Visa", category: "Dining", issues: [], history: true },
        { row: 3, date: "2026-11-02", description: "New", amount: -3, account: "Visa", category: "Dining", issues: [] },
      ],
      sessionId: "transformed-1",
      accountIds: [4],
      columnsLine: "Date · Description · Amount",
    });

    expect(html).to.match(/data-testid="txn-row-status">History</);
  });

  it("counts history rows in the check's sentence", () => {
    expect(describeCheck(summary)).to.include("1 is history, older than what's stored; kept out of Needs review.");
  });

  it("does not send rows needing a category to Needs review when some of them are history (#2473)", () => {
    const sentence = describeCheck({ ...summary, needsCategoryCount: 2 });
    expect(sentence).to.include("2 new ones need a category.");
    expect(sentence).to.not.include("go to Needs review");
  });

  it("reports what a history import added and that none of it needs review", () => {
    const html = generateImportResult({
      added: 412, duplicates: 0, invalid: 0, historyCount: 412, importedFrom: "2025-01-04", importedTo: "2026-02-27",
    });

    expect(html).to.match(/data-testid="import-history-result"[^>]*>Added 412 transactions, Jan 2025 → Feb 2026\. 0 in Needs Review\./);
  });

  it("keeps the usual result line when nothing imported as history", () => {
    const html = generateImportResult({ added: 2, duplicates: 0, invalid: 0, historyCount: 0 });

    expect(html).not.to.include("import-history-result");
    expect(html).to.include("2 added");
  });
});

// #1146: once the bank has no older history, the row says so and points at CSV.
describe("history range once SimpleFIN has no more (#1146)", () => {
  pinTimezone("America/New_York");
  const NOW = new Date(2026, 10, 9, 12);

  it("reads History complete with the earliest month, and offers a CSV for anything older", () => {
    const html = renderHistoryRange(7, { earliest: "2025-03-14", latest: "2026-11-02" }, { now: NOW, complete: true });

    expect(html).to.include("History complete · earliest Mar 2025 ·");
    expect(html).to.match(/<a [^>]*href="\/api\/import\?option=csv&amp;account=7"[^>]*data-testid="account-add-history-7"[^>]*>Older\? Import a CSV<\/a>/);
  });

  it("marks the Live Connections row of a history-complete account", () => {
    const html = generateLiveConnectionsContent({
      connected: true,
      now: NOW,
      connections: [{ id: 1, account_id: 3, provider: "simplefin", external_account_id: "A", sync_status: "connected", last_synced_at: null, last_error: null, account_name: "Checking", bank_name: null, history_complete: 1 }],
      historyRanges: { 3: { earliest: "2025-03-14", latest: "2026-11-02" } },
    });

    expect(html).to.include("History complete · earliest Mar 2025");
  });

  it("says how many older transactions a sync added as history", () => {
    const { generateSyncSummary } = require("../../dist/views/LiveConnectionsView");
    const html = generateSyncSummary({
      accounts: [{ accountId: 3, status: "connected", imported: 2, duplicates: 0, invalid: 0, backfilled: 40 }],
    });

    expect(html).to.include("Added 40 older transactions as history.");
  });
});
