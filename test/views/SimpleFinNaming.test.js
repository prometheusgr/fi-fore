// Every user-visible sync string for a SimpleFIN account names SimpleFIN (#2475).
const { expect } = require("chai");
const { pinTimezone } = require("../helpers/pinTimezone");
const { renderSyncBox } = require("../../dist/views/components/SyncBox");
const { renderAccountSummaryPanel } = require("../../dist/views/components/AccountSummaryPanel");
const { renderHomeNeedsYou } = require("../../dist/views/HomeView");
const { renderCashFreshness } = require("../../dist/views/days/CashFreshness");
const { generateLiveConnectionsView } = require("../../dist/views/LiveConnectionsView");

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
// Sync wording that hides who syncs: a bank, a live connection, or a bare verb.
const UNNAMED = [/\bbanks? synced\b/i, /\bbank sync\b/i, /\blive connection/i, /\bbank data not updated\b/i, /^Last synced/, /\bnot synced yet\b/i, /\bre-login\b/i, /\breauthorization\b/i];

function expectNamed(html, label) {
  const words = text(html);
  expect(words, label).to.include("SimpleFIN");
  for (const pattern of UNNAMED) expect(words, `${label}: ${pattern}`).to.not.match(pattern);
}

describe("SimpleFIN named wherever its sync shows (#2475)", () => {
  pinTimezone("America/Los_Angeles");

  describe("sidebar sync box", () => {
    const bank = (overrides = {}) => ({ name: "Chase", accountNames: ["Checking"], lastSyncedAt: "2026-12-15 12:00:00", failed: false, stale: false, pending: false, ...overrides });
    const status = (overrides = {}) => ({
      lastImportedAt: null,
      lastSyncedAt: "2026-12-15 12:00:00",
      lastSyncFailed: false,
      hoursUntilNextSync: 0,
      currentCount: 1,
      currentSyncedAt: "2026-12-15 12:00:00",
      banks: [bank()],
      ...overrides,
    });
    const headline = (html) => text(/data-testid="sync-box-headline">([\s\S]*?)<\/span>\s*<\/span>/.exec(html)[1]);

    it("says SimpleFIN synced, then Sync now", () => {
      const html = renderSyncBox(status());
      expect(headline(html)).to.equal("SimpleFIN synced 2026-12-15");
      expect(html).to.include('aria-label="SimpleFIN sync"');
      expectNamed(html, "current");
    });

    it("names SimpleFIN when behind, failed, or not synced yet", () => {
      const behind = renderSyncBox(status({ currentCount: 0, currentSyncedAt: null, banks: [bank({ stale: true })] }));
      expect(headline(behind)).to.equal("SimpleFIN last synced 2026-12-15");
      expect(text(behind)).to.include("Chase: SimpleFIN synced 2026-12-15");
      expectNamed(behind, "behind");

      const failed = renderSyncBox(status({ currentCount: 0, currentSyncedAt: null, lastSyncedAt: null, lastSyncFailed: true, banks: [bank({ lastSyncedAt: null, failed: true, stale: true })] }));
      expect(headline(failed)).to.equal("SimpleFIN sync failed");
      expect(text(failed)).to.include("Chase: SimpleFIN sync failed");
      expectNamed(failed, "failed");

      const never = renderSyncBox(status({ currentCount: 0, currentSyncedAt: null, lastSyncedAt: null, banks: [bank({ lastSyncedAt: null, pending: true })] }));
      expect(headline(never)).to.equal("SimpleFIN hasn't synced yet");
      expectNamed(never, "never");
    });

    it("a failed bank links to Import, where SimpleFIN's problem and its fix show", () => {
      const html = renderSyncBox(status({ currentCount: 0, banks: [bank({ failed: true, stale: true })] }));
      expect(html).to.match(/<a [^>]*href="\/api\/import"[^>]*data-testid="sync-box-see-why"[^>]*>See why<\/a>/);
    });

    it("a household with no SimpleFIN link keeps its import wording", () => {
      const html = renderSyncBox(status({ banks: [], lastImportedAt: "2026-12-15 12:00:00" }));
      expect(text(html)).to.not.include("SimpleFIN");
      expect(text(html)).to.include("Imported");
    });
  });

  describe("account card", () => {
    const sync = { source: "sync", provider: "simplefin", bankName: "Chase", action: "sync" };
    const row = (overrides = {}) => ({
      id: 1,
      name: "Checking",
      balance: 100,
      statementDate: null,
      lastTransactionDate: "2026-12-14",
      lastPulledAt: "2026-12-15 12:00:00",
      source: "simplefin",
      attention: null,
      update: sync,
      ...overrides,
    });
    const card = (r) => {
      const html = renderAccountSummaryPanel({ hasAccounts: true, groups: [{ type: "cash", total: r.balance, accounts: [r] }] }, { today: "2026-12-15" });
      return /<div[^>]*data-testid="account-summary-card-1"[\s\S]*?<\/div>\s*<\/li>/.exec(html)[0];
    };

    it("says SimpleFIN synced, and SimpleFIN hasn't synced yet", () => {
      expect(text(card(row()))).to.include("SimpleFIN synced 2026-12-15");
      expectNamed(card(row()), "synced");
      expect(text(card(row({ lastPulledAt: null, source: null })))).to.include("SimpleFIN hasn't synced yet");
      expectNamed(card(row({ lastPulledAt: null, source: null })), "never");
    });

    it("an unknown provider's name is escaped in the card line", () => {
      const html = card(row({ update: { ...sync, provider: "<b>x" } }));
      expect(html).to.include("&lt;b&gt;x synced");
      expect(html).to.not.include("<b>x");
    });

    it("a sign-in SimpleFIN needs says so, and Reconnect names SimpleFIN", () => {
      const reauth = card(row({ attention: { reason: "reauth", tone: "attention", word: "Needs a new SimpleFIN sign-in", belowZero: false }, update: { ...sync, action: "reconnect" } }));
      expect(text(reauth)).to.include("Needs a new SimpleFIN sign-in");
      expect(reauth).to.match(/href="\/api\/live-connections"[^>]*>Reconnect SimpleFIN</);
      expectNamed(reauth, "reauth");
    });

    it("Sync names SimpleFIN", () => {
      expect(card(row())).to.match(/href="\/api\/import"[^>]*>Sync with SimpleFIN</);
    });
  });

  describe("Home › Needs you", () => {
    const attention = { reason: "old", tone: "attention", word: "Not updated in 6 days" };
    const item = (overrides = {}) => ({ kind: "account", accountId: 2, name: "Checking", attention, source: "sync", bankName: "Chase", action: "sync", ...overrides });

    it("names SimpleFIN as the source and on the button", () => {
      const html = renderHomeNeedsYou([item()], "2026-12");
      expect(text(html)).to.include("SimpleFIN · Chase");
      expect(text(html)).to.include("Sync with SimpleFIN");
      expectNamed(html, "sync row");
    });

    it("a held sync and a sign-in both name SimpleFIN", () => {
      expectNamed(renderHomeNeedsYou([item()], "2026-12", 3), "held");
      expect(text(renderHomeNeedsYou([item()], "2026-12", 3))).to.include("SimpleFIN sync in 3h");
      const reauth = renderHomeNeedsYou([item({ action: "reconnect", attention: { reason: "reauth", tone: "attention", word: "Needs a new SimpleFIN sign-in" } })], "2026-12");
      expect(text(reauth)).to.include("Reconnect SimpleFIN");
      expectNamed(reauth, "reauth");
    });
  });

  describe("Days › Cash freshness", () => {
    const freshness = (stale) => renderCashFreshness({ freshness: { asOf: null, stale: [stale] } });

    it("names SimpleFIN for a linked account, and keeps import words for one that isn't", () => {
      const old = freshness({ accountName: "Checking", kind: "old", lastDataAt: "2026-12-01 09:00:00", linked: true });
      expect(text(old)).to.include("Checking: SimpleFIN last synced");
      expect(text(old)).to.include("Sync with SimpleFIN");
      expectNamed(old, "old");

      const reauth = freshness({ accountName: "Checking", kind: "reauth", lastDataAt: null, linked: true });
      expect(text(reauth)).to.include("Checking: needs a new SimpleFIN sign-in");
      expect(text(reauth)).to.include("Reconnect SimpleFIN");
      expectNamed(reauth, "reauth");

      const never = freshness({ accountName: "Checking", kind: "never", lastDataAt: null, linked: true });
      expect(text(never)).to.include("Checking: SimpleFIN hasn't synced it yet");

      const csv = freshness({ accountName: "Savings", kind: "old", lastDataAt: "2026-12-01 09:00:00", linked: false });
      expect(text(csv)).to.include("Savings last imported");
      expect(text(csv)).to.not.include("SimpleFIN");
    });
  });

  describe("SimpleFIN connection page", () => {
    it("is called SimpleFIN connection", () => {
      const html = generateLiveConnectionsView({ connected: true, connections: [] });
      expect(html).to.include("<title>SimpleFIN connection - fi-fore</title>");
    });
  });
});
