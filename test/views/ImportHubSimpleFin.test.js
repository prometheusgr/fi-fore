const { expect } = require("chai");

const { generateImportHubView } = require("../../dist/views/ImportHubView");

const ACCOUNTS = [{ id: 7, name: "Joint Checking", account_type: "cash" }];
const link = (overrides) => ({
  id: 1,
  account_id: 7,
  provider: "simplefin",
  external_account_id: "ACT-CHK",
  external_connection_id: "CON-1",
  sync_status: "connected",
  last_synced_at: "2026-12-15 09:00:00",
  last_attempted_at: "2026-12-15 09:00:00",
  last_error: null,
  account_name: "Joint Checking",
  bank_name: "First Bank",
  ...overrides,
});

const step1 = (html) => html.match(/<section class="card import-step" data-testid="import-step-file"[\s\S]*?<\/section>/)[0];
const primaries = (html) => step1(html).match(/class="btn btn-primary[^"]*"/g) ?? [];
const way = (html) => html.match(/<li class="import-way[^"]*" data-testid="import-way-simplefin">[\s\S]*?<\/li>/)[0];

describe("Import step 1: SimpleFIN named, its problems linked, a first-time state (#2475)", () => {
  describe("first time: no SimpleFIN, no accounts", () => {
    const html = generateImportHubView({ accounts: [], simpleFin: { connected: false, connections: [] } });

    it("shows one purpose line and the three ways in, none leading", () => {
      expect(html.match(/data-testid="purpose-line"/g)).to.have.length(1);
      expect(primaries(html)).to.have.length(0);
      expect(step1(html)).to.match(/<label class="btn btn-secondary import-file-button" for="csv-file">Choose file<\/label>/);
      expect(way(html)).to.include('class="btn btn-secondary"');
      expect(html).to.include('data-testid="import-way-download"');
    });

    it("says in one line what SimpleFIN is and links to SimpleFIN Bridge for a setup token, with no 'synced'", () => {
      const row = way(html);
      expect(row).to.include("A paid service, about $15/yr, that syncs most US banks for you.");
      expect(row).to.match(/<a href="https:\/\/bridge\.simplefin\.org\/" target="_blank" rel="noopener noreferrer"[^>]*>Get a setup token at SimpleFIN Bridge<\/a>/);
      expect(row).to.include("Connect SimpleFIN");
      expect(step1(html)).to.not.match(/synced/i);
    });
  });

  describe("not connected, with accounts", () => {
    it("Choose file leads and Connect SimpleFIN follows", () => {
      const html = generateImportHubView({ accounts: ACCOUNTS, simpleFin: { connected: false, connections: [] } });
      expect(primaries(html)).to.have.length(1);
      expect(step1(html)).to.match(/<label class="btn btn-primary import-file-button"/);
    });
  });

  describe("connected", () => {
    it("names the sync Sync with SimpleFIN and says when SimpleFIN last synced", () => {
      const html = generateImportHubView({ accounts: ACCOUNTS, simpleFin: { connected: true, connections: [link({})] } });
      expect(way(html)).to.match(/<h3[^>]*>Sync with SimpleFIN<\/h3>/);
      expect(way(html)).to.match(/data-testid="import-hub-last-synced">SimpleFIN last synced <time/);
    });

    it("Sync now leads and Choose file steps back, once an account syncs through SimpleFIN", () => {
      const html = generateImportHubView({ accounts: ACCOUNTS, simpleFin: { connected: true, connections: [link({})] } });
      expect(primaries(html)).to.have.length(1);
      expect(way(html)).to.match(/class="btn btn-primary"[^>]*data-testid="import-hub-sync-now"/);
      expect(step1(html)).to.match(/<label class="btn btn-secondary import-file-button"/);
    });

    it("names SimpleFIN's own page SimpleFIN connection", () => {
      const html = generateImportHubView({ accounts: ACCOUNTS, simpleFin: { connected: true, connections: [link({})] } });
      expect(way(html)).to.match(/data-testid="import-hub-bank-connections">SimpleFIN connection<\/a>/);
      expect(html).to.not.include("Add or disconnect a bank");
    });

    it("shows each SimpleFIN problem with its link, unlinked accounts too", () => {
      const html = generateImportHubView({
        accounts: ACCOUNTS,
        simpleFin: { connected: true, connections: [link({ sync_status: "needs_reauth" })], unlinkedCount: 2 },
      });
      expect(way(html)).to.include('data-problem="reauth"');
      expect(way(html)).to.include("Reconnect at SimpleFIN Bridge");
      expect(way(html)).to.include('data-problem="unlinked"');
      expect(way(html)).to.include("Link them");
    });

    it("connected but nothing synced yet: says which accounts SimpleFIN will bring and when the first sync runs", () => {
      const never = { last_synced_at: null, last_attempted_at: null };
      const html = generateImportHubView({
        accounts: ACCOUNTS,
        simpleFin: { connected: true, connections: [link(never), link({ ...never, id: 2, account_id: 8, account_name: "Savings" })] },
      });
      expect(way(html)).to.include('data-testid="import-hub-first-sync"');
      expect(way(html)).to.include("SimpleFIN will bring Joint Checking and Savings.");
      expect(way(html)).to.include("The first sync runs when you choose Sync now.");
      expect(way(html)).to.include("SimpleFIN hasn't synced yet");
    });

    it("a held first sync says when it can run", () => {
      const usage = { count: 24, limit: 24, room: 0, hold: { reason: "limit", hours: 3 } };
      const html = generateImportHubView({ accounts: ACCOUNTS, simpleFin: { connected: true, connections: [link({ last_synced_at: null })], usage } });
      expect(way(html)).to.include("The first sync can run in 3h.");
    });

    it("connected with no account linked: says so, offers Link accounts, and Choose file still leads", () => {
      const html = generateImportHubView({ accounts: ACCOUNTS, simpleFin: { connected: true, connections: [] } });
      expect(way(html)).to.include("SimpleFIN is connected, but no account is linked to it yet.");
      expect(way(html)).to.not.include('data-testid="import-hub-sync-now"');
      expect(way(html)).to.include('data-testid="import-hub-manage"');
      expect(step1(html)).to.match(/<label class="btn btn-primary import-file-button"/);
      expect(primaries(html)).to.have.length(1);
    });

    it("the sample household shows SimpleFIN connected but doesn't sync (#2456)", () => {
      const html = generateImportHubView({ accounts: ACCOUNTS, simpleFin: { connected: true, connections: [link({})], sample: true } });
      expect(way(html)).to.match(/data-testid="import-hub-sync-now"[^>]*disabled/);
      expect(way(html)).to.include("The sample household doesn't sync with SimpleFIN.");
      expect(html).to.not.include("Connect SimpleFIN");
    });
  });
});
