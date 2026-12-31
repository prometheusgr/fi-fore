const { expect } = require("chai");

const { generateLiveConnectionsView, generateLiveConnectionsContent } = require("../../dist/views/LiveConnectionsView");

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("Bank connections page (#737)", () => {
  const disconnected = { connected: false, connections: [] };
  const connected = {
    connected: true,
    connections: [
      {
        account_id: 1,
        account_name: "Everyday Checking",
        bank_name: "Chase",
        sync_status: "connected",
        last_synced_at: "2026-10-20 10:00:00",
        last_error: null,
      },
    ],
  };

  it("is titled Bank connections, with the lede pointing at Import", () => {
    const html = generateLiveConnectionsView(disconnected);
    expect(html).to.not.include("<h2>Bank connections</h2>");
    expect(html).to.include("See which banks fi-fore pulls from and fix one that stops");
    expect(html).to.match(/<a href="\/api\/import\?option=sync" data-testid="bank-connections-import-link"[\s\S]{0,200}>Go to Import ›<\/a>/);
    expect(html).to.not.include("Live Connections");
    expect(html).to.not.include("Import &amp; Connections");
  });

  it("opens the Import hub's sync card from the lede and the empty state", () => {
    const page = generateLiveConnectionsView(disconnected);
    const html = page.slice(page.indexOf('<div class="page-content">'));
    const syncUrls = [...html.matchAll(/href="([^"]*\/api\/import[^"]*)"/g)].map((m) => m[1]);
    expect(syncUrls.length).to.be.greaterThan(0);
    for (const url of syncUrls) expect(decodeURIComponent(url)).to.include("option=sync");
  });

  it("asks for a connection instead of a token, and offers Connect SimpleFIN", () => {
    const html = generateLiveConnectionsContent(disconnected);
    expect(html).to.include('data-testid="empty-state"');
    expect(text(html)).to.include("No bank connected.");
    expect(html).to.include("Connect SimpleFIN");
    expect(html).to.not.include('data-testid="simplefin-token-input"');
  });

  it("keeps the CSV import link and the token form off this page", () => {
    const html = generateLiveConnectionsView(disconnected);
    expect(html).to.not.include('data-testid="import-csv-link"');
    expect(html).to.not.include('data-testid="simplefin-token-input"');
  });

  it("still manages a connection: status, Sync now, Manage accounts, Disconnect", () => {
    const html = generateLiveConnectionsView(connected);
    for (const id of ["simplefin-sync-now", "simplefin-manage", "simplefin-disconnect", "unlink-connection-1"]) {
      expect(html, id).to.include(`data-testid="${id}"`);
    }
  });

  it("keeps the failed-sync CSV fallback, pointing at the Import hub's CSV option", () => {
    const html = generateLiveConnectionsContent({
      connected: true,
      connections: [
        {
          account_id: 2,
          account_name: "Card",
          bank_name: null,
          sync_status: "error",
          last_synced_at: null,
          last_error: "token revoked",
        },
      ],
    });
    const notice = html.match(/data-testid="sync-fallback-notice-2"[\s\S]*?<\/div>/)[0];
    expect(notice).to.include('href="/api/import?option=csv"');
  });

  it("has no inline handlers", () => {
    for (const state of [disconnected, connected]) {
      expect(generateLiveConnectionsView(state)).to.not.match(/\son(click|change|input|submit)=/i);
    }
  });
});
