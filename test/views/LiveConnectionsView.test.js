const { expect } = require("chai");
const { pinTimezone } = require("../helpers/pinTimezone");

let LiveConnectionsView;
try {
  LiveConnectionsView = require("../../dist/views/LiveConnectionsView");
} catch {
  LiveConnectionsView = require("../../src/views/LiveConnectionsView");
}

const {
  generateLiveConnectionsView,
  generateLiveConnectionsContent: renderContent,
  generateSimpleFinMapping,
  generateSyncSummary: generateSyncSummaryForTest,
} = LiveConnectionsView;

function generateLiveConnectionsContent(connections, overrides = {}) {
  return renderContent({ connected: connections.length > 0, connections, ...overrides });
}

function makeConnection(accountId, overrides = {}) {
  return {
    id: accountId,
    account_id: accountId,
    provider: "simplefin",
    external_account_id: `ACT-${accountId}`,
    sync_status: "connected",
    last_synced_at: "2026-09-26T12:00:00.000Z",
    last_error: null,
    account_name: "Everyday Checking",
    bank_name: "Chase",
    ...overrides,
  };
}

describe("generateLiveConnectionsContent HTML", () => {
  it("renders an empty state when there are no live connections", () => {
    const html = generateLiveConnectionsContent([]);
    expect(html).to.include('data-testid="empty-state"');
  });

  it("renders a row per linked account with account name, bank name and status badge", () => {
    const html = generateLiveConnectionsContent([makeConnection(1)]);
    expect(html).to.include('data-testid="live-connection-row-1"');
    expect(html).to.include("Everyday Checking");
    expect(html).to.include("Chase");
    expect(html).to.include('data-testid="connection-status-badge-1"');
    expect(html).to.include("connected");
  });

  it("renders an account with no bank without a bank name", () => {
    const html = generateLiveConnectionsContent([
      makeConnection(1, { bank_name: null }),
    ]);
    expect(html).to.include("Everyday Checking");
    expect(html).not.to.include("null");
  });

  it("shows last synced time when present", () => {
    const html = generateLiveConnectionsContent([makeConnection(1)]);
    expect(html).to.include('data-testid="last-synced-1"');
  });

  it("shows the last error when sync_status is error", () => {
    const html = generateLiveConnectionsContent([
      makeConnection(2, {
        sync_status: "error",
        last_error: "token revoked",
        last_synced_at: null,
      }),
    ]);
    expect(html).to.include('data-testid="connection-status-badge-2"');
    expect(html).to.include("error");
    expect(html).to.include("token revoked");
  });

  it("renders an Unlink button per connection, with no confirm (Manage accounts undoes it)", () => {
    const html = generateLiveConnectionsContent([makeConnection(1)]);
    const unlink = html.match(/<button[^>]*data-testid="unlink-connection-1"[^>]*>/s)[0];
    expect(unlink).to.include('hx-post="/api/live-connections/1/unlink"');
    expect(unlink).not.to.include("hx-confirm");
    expect(html).not.to.include("disconnect-connection-1");
  });

  it("has no per-account sync button; Sync now syncs every account", () => {
    const html = generateLiveConnectionsContent([makeConnection(1)]);
    expect(html).not.to.include("sync-now-1");
    expect(html).to.include('data-testid="simplefin-sync-now"');
  });

  it("shows a CSV-fallback notice when sync_status is error", () => {
    const html = generateLiveConnectionsContent([
      makeConnection(2, {
        sync_status: "error",
        last_error: "token revoked",
        last_synced_at: null,
      }),
    ]);
    expect(html).to.include('data-testid="sync-fallback-notice-2"');
    expect(html.toLowerCase()).to.include("csv");
  });

  describe("a bank needing a sign-in (#740)", () => {
    const reauth = (id, overrides = {}) =>
      makeConnection(id, { sync_status: "needs_reauth", last_error: "SimpleFIN: Authentication required", ...overrides });

    it("shows the fixed sentence and a Reconnect link to Bridge, without SimpleFIN's raw message (#1048)", () => {
      const html = generateLiveConnectionsContent([reauth(3)]);
      expect(html).to.include('data-testid="connection-needs-reauth-3"');
      expect(html).to.include("SimpleFIN can't reach Chase. Sign in again at SimpleFIN Bridge.");
      expect(html).not.to.include("Authentication required");
      expect(html).not.to.include('data-testid="connection-error-3"');
      expect(html).to.include("Sign in there, then choose Sync now.");
      expect(html).to.include("Needs re-login");
      const link = html.match(/<a[^>]*data-testid="simplefin-reconnect-3"[^>]*>/)[0];
      expect(link).to.include('href="https://bridge.simplefin.org/"');
      expect(link).to.include('target="_blank"');
      expect(link).to.include('rel="noopener noreferrer"');
      expect(link).to.include("btn btn-secondary");
    });

    it("names the bank in its row, escaped, and once: not again above the table (#1048, #2475)", () => {
      const html = generateLiveConnectionsContent([reauth(3, { bank_name: "Joint <b>Bank" })]);
      expect(html).to.include("SimpleFIN can't reach Joint &lt;b&gt;Bank.");
      expect(html.match(/SimpleFIN can&#39;t reach|SimpleFIN can't reach/g)).to.have.length(1);
      expect(html).to.not.include('data-problem="reauth"');
    });

    it("lost access hitting every account says so once, above the table, not in each row (#2475)", () => {
      const revoked = "SimpleFIN access was revoked. Disconnect and connect a new token.";
      const html = generateLiveConnectionsContent([1, 2, 3].map((id) => makeConnection(id, { sync_status: "error", last_error: revoked })));
      expect(html.match(/data-testid="simplefin-new-token-link"/g)).to.have.length(1);
      expect(html.match(/data-testid="simplefin-paste-token"/g)).to.have.length(1);
      expect(html).to.include('data-testid="sync-fallback-notice-3"');
    });

    it("keeps Sync now enabled inside the window, with no countdown, so the Reconnect advice works (#1048)", () => {
      const NOW = new Date("2026-10-19T15:00:00Z");
      const html = renderContent({
        connected: true,
        connections: [
          reauth(3, { last_synced_at: "2026-10-19 13:00:00", last_attempted_at: "2026-10-19 14:00:00" }),
          makeConnection(4, { last_synced_at: "2026-10-19 13:00:00", last_attempted_at: "2026-10-19 13:00:00" }),
        ],
        now: NOW,
      });
      expect(html.match(/<button[^>]*data-testid="simplefin-sync-now"[^>]*>/)[0]).not.to.match(/\sdisabled(?=[\s>])/);
      expect(html).not.to.include('data-testid="sync-next-in"');
    });

    it("hides the balance check on a row that needs a re-login or failed, but not on a healthy one (#1048)", () => {
      const check = { status: "matches", difference: 0, staleDays: null, startingBalance: null };
      const html = renderContent({
        connected: true,
        connections: [reauth(3), makeConnection(4, { sync_status: "error", last_error: "boom" }), makeConnection(5)],
        balanceChecks: { 3: check, 4: check, 5: check },
      });
      expect(html).not.to.include('data-testid="balance-check-3"');
      expect(html).not.to.include('data-testid="balance-check-4"');
      expect(html).to.include('data-testid="balance-check-5"');
    });

    it("points Reconnect at sfin_url, else org_url, else the Bridge root (#741)", () => {
      const hrefOf = (overrides) =>
        generateLiveConnectionsContent([reauth(3, overrides)]).match(/<a[^>]*data-testid="simplefin-reconnect-3"[^>]*>/)[0].match(/href="([^"]*)"/)[1];
      expect(hrefOf({ sfin_url: "https://beta-bridge.simplefin.org/c/1", org_url: "https://www.firstbank.example/" })).to.equal("https://beta-bridge.simplefin.org/c/1");
      expect(hrefOf({ sfin_url: null, org_url: "https://www.firstbank.example/" })).to.equal("https://www.firstbank.example/");
      expect(hrefOf({ sfin_url: null, org_url: null })).to.equal("https://bridge.simplefin.org/");
    });

    it("never renders a non-https org_url into an href (#741)", () => {
      for (const bad of ["http://bank.example/", "javascript:alert(1)"]) {
        const html = generateLiveConnectionsContent([reauth(3, { org_url: bad })]);
        expect(html, bad).to.not.include(bad);
        expect(html).to.include('href="https://bridge.simplefin.org/"');
      }
    });

    it("escapes HTML metacharacters in a stored org_url (#741)", () => {
      const html = generateLiveConnectionsContent([reauth(3, { org_url: "https://bank.example/in?a=1&b='2'" })]);
      expect(html).to.include("https://bank.example/in?a=1&amp;b=");
      expect(html).to.not.include("a=1&b=");
    });

    it("keeps Disconnect and Unlink on the screen whatever the Reconnect target (#741)", () => {
      const html = generateLiveConnectionsContent([reauth(3, { org_url: "http://bank.example/" })]);
      expect(html).to.include('data-testid="simplefin-disconnect"');
      expect(html).to.include('data-testid="unlink-connection-3"');
    });

    it("escapes SimpleFIN's message", () => {
      const html = generateLiveConnectionsContent([reauth(3, { last_error: "<script>x</script>" })]);
      expect(html).to.not.include("<script>x</script>");
    });

    it("omits the CSV fallback and keeps Unlink and Disconnect reachable", () => {
      const html = generateLiveConnectionsContent([reauth(3)]);
      expect(html).to.not.include('data-testid="sync-fallback-notice-3"');
      expect(html).to.not.include("import this account");
      expect(html).to.include('data-testid="unlink-connection-3"');
      expect(html).to.include('data-testid="simplefin-disconnect"');
    });

    it("leaves each sign-in to its row, with its Reconnect button (#2475)", () => {
      const html = generateLiveConnectionsContent([makeConnection(1), reauth(3, { external_connection_id: "CON-A" }), reauth(4, { external_connection_id: "CON-B", bank_name: "Second Bank" })]);
      expect(html).to.not.include('data-problem="reauth"');
      expect(html).to.include('data-testid="simplefin-reconnect-3"');
      expect(html).to.include('data-testid="simplefin-reconnect-4"');
    });

    it("renders no problem or reconnect link when nothing needs a sign-in", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)]);
      expect(html).to.not.include('data-testid="simplefin-problems"');
      expect(html).to.not.include("simplefin-reconnect-");
    });

    it("counts a needs_reauth account's imported rows in the sync summary", () => {
      const html = generateSyncSummaryForTest({
        accounts: [
          { accountId: 3, status: "needs_reauth", imported: 2, duplicates: 0, matchedCsv: 0, invalid: 0, error: "SimpleFIN: Authentication required" },
        ],
      });
      expect(html).to.include("Imported 2 transactions across 1 account.");
    });

    it("links the repeating charges a sync found that aren't in the plan (#2158, #2475)", () => {
      const result = { accounts: [{ accountId: 3, status: "connected", imported: 4, duplicates: 0, matchedCsv: 0, invalid: 0 }] };
      const html = generateSyncSummaryForTest(result, false, 2);
      expect(html).to.match(/<a href="\/api\/forecasts\?show=history"[^>]*data-testid="import-recurring-link">2 repeating charges aren't in your plan ›<\/a>/);
      expect(generateSyncSummaryForTest(result, false, 0)).to.not.include("import-recurring-link");
    });

    describe("pending charges (#742)", () => {
      const acct = (overrides = {}) => ({ accountId: 3, status: "connected", imported: 0, duplicates: 0, matchedCsv: 0, invalid: 0, ...overrides });
      const note = (html) => (html.match(/data-testid="simplefin-pending-note"[^>]*>([\s\S]*?)<\/div>/) || [])[1];

      it("says how many charges are pending and that they will be imported", () => {
        const html = generateSyncSummaryForTest({ accounts: [acct({ pendingCount: 3, pendingStale: false })] });
        expect(note(html)).to.include("3 charges are pending at your bank; they'll be imported once they post.");
      });

      it("uses the singular for one charge", () => {
        const html = generateSyncSummaryForTest({ accounts: [acct({ pendingCount: 1 })] });
        expect(note(html)).to.include("1 charge is pending at your bank; it'll be imported once it posts.");
      });

      it("adds the counts of several accounts into one sentence", () => {
        const html = generateSyncSummaryForTest({
          accounts: [acct({ pendingCount: 2 }), acct({ accountId: 4, pendingCount: 1 }), acct({ accountId: 5, pendingCount: 0 })],
        });
        expect(html.match(/simplefin-pending-note/g)).to.have.length(1);
        expect(note(html)).to.include("3 charges are pending");
      });

      it("says still waiting to post when every account's pending charges are stale", () => {
        const html = generateSyncSummaryForTest({ accounts: [acct({ pendingCount: 2, pendingStale: true })] });
        expect(note(html)).to.include("2 charges are pending at your bank and still waiting to post.");
        expect(note(html)).to.not.include("imported once");
      });

      it("keeps the imported wording when one account's pending charges are recent", () => {
        const html = generateSyncSummaryForTest({
          accounts: [acct({ pendingCount: 1, pendingStale: true }), acct({ accountId: 4, pendingCount: 1, pendingStale: false })],
        });
        expect(note(html)).to.include("they'll be imported once they post");
      });

      it("renders nothing for zero or unknown pending", () => {
        const html = generateSyncSummaryForTest({ accounts: [acct({ pendingCount: 0 }), acct({ accountId: 4 })] });
        expect(html).to.not.include("simplefin-pending-note");
      });

      it("still reports pending for an errored account that imported nothing, outside the error slot", () => {
        const html = generateSyncSummaryForTest({
          accounts: [acct({ status: "needs_reauth", error: "x", pendingCount: 2 })],
        });
        expect(note(html)).to.include("2 charges are pending");
        expect(html).to.not.include("simplefin-sync-result");
        expect(html).to.not.include("alert-error");
      });

      it("is not a failure: it uses the info alert, not the success one", () => {
        const html = generateSyncSummaryForTest({ accounts: [acct({ pendingCount: 1 })] });
        expect(html).to.match(/alert alert-info"[^>]*data-testid="simplefin-pending-note"/);
      });
    });

    describe("SimpleFIN's warnings (#2440)", () => {
      const acct = { accountId: 3, status: "connected", imported: 2, duplicates: 0, matchedCsv: 0, invalid: 0 };
      const warning = (html) => (html.match(/data-testid="simplefin-sync-warnings"[^>]*>([\s\S]*?)<\/div>/) || [])[1];

      it("shows SimpleFIN's text as sent, in one warning alert beside the import count", () => {
        const html = generateSyncSummaryForTest({ accounts: [acct], warnings: ["You are making too many requests."] });
        expect(html).to.match(/class="alert alert-warning"[^>]*data-testid="simplefin-sync-warnings"/);
        expect(warning(html)).to.include("SimpleFIN sent a warning:");
        expect(warning(html)).to.include("You are making too many requests.");
        expect(html.indexOf("simplefin-sync-warnings")).to.be.lessThan(html.indexOf("simplefin-sync-result"));
      });

      it("puts several warnings in the same alert", () => {
        const html = generateSyncSummaryForTest({ accounts: [acct], warnings: ["First.", "Second."] });
        expect(html.match(/simplefin-sync-warnings/g)).to.have.length(1);
        expect(warning(html)).to.include("SimpleFIN sent 2 warnings:");
        expect(warning(html)).to.include("First.").and.to.include("Second.");
      });

      it("escapes the text, since it comes from SimpleFIN", () => {
        const html = generateSyncSummaryForTest({ accounts: [acct], warnings: ["<b>slow</b>"] });
        expect(warning(html)).to.include("&lt;b&gt;slow&lt;/b&gt;");
      });

      it("still shows when the sync imported nothing", () => {
        const html = generateSyncSummaryForTest({ accounts: [{ ...acct, status: "error", imported: 0, error: "x" }], warnings: ["Slow down."] });
        expect(warning(html)).to.include("Slow down.");
      });

      it("renders nothing without warnings", () => {
        expect(generateSyncSummaryForTest({ accounts: [acct], warnings: [] })).to.not.include("simplefin-sync-warnings");
      });
    });

    it("leaves a needs_reauth account that imported nothing out of the sync summary", () => {
      const html = generateSyncSummaryForTest({
        accounts: [{ accountId: 3, status: "needs_reauth", imported: 0, duplicates: 0, matchedCsv: 0, invalid: 0, error: "x" }],
      });
      expect(html).to.equal("");
    });
  });

  it("points the failed-sync CSV link at the Import hub's CSV option, not bank setup (#737)", () => {
    const html = generateLiveConnectionsContent([
      makeConnection(2, { sync_status: "error", last_error: "token revoked" }),
    ]);
    expect(html).to.include('href="/api/import?option=csv"');
    expect(html).not.to.include("/api/bank-setup");
  });

  it("offers no CSV link in the empty state: this page only manages connections (#737)", () => {
    const html = generateLiveConnectionsContent([]);
    expect(html).not.to.include('data-testid="import-csv-link"');
  });

  it("does not show a CSV-fallback notice when connected", () => {
    const html = generateLiveConnectionsContent([makeConnection(1)]);
    expect(html).not.to.include('data-testid="sync-fallback-notice-1"');
  });

  it("does not tell the user to contact an administrator", () => {
    const html = generateLiveConnectionsContent([]);
    expect(html).not.to.include("admin-assisted-notice");
    expect(html.toLowerCase()).not.to.include("administrator");
  });

  it("does not mention Teller anywhere on the page", () => {
    const html = generateLiveConnectionsView({ connected: true, connections: [makeConnection(1)] });
    expect(html).not.to.match(/teller/i);
  });

  it("escapes account names, bank names and error messages to prevent HTML injection", () => {
    const html = generateLiveConnectionsContent([
      makeConnection(1, {
        account_name: "<script>alert(1)</script>",
        bank_name: "<b>bank</b>",
        last_error: "<img src=x onerror=alert(1)>",
      }),
    ]);
    expect(html).not.to.include("<script>alert(1)</script>");
    expect(html).not.to.include("<b>bank</b>");
    expect(html).not.to.include("<img src=x onerror=alert(1)>");
  });

  describe("last synced date west of UTC (#288)", () => {
    pinTimezone("America/Los_Angeles");

    it("renders the sync time for the browser to localize instead of Invalid Date", () => {
      const html = generateLiveConnectionsContent([
        makeConnection(1, { last_synced_at: "2026-10-13T03:46:54.000Z" }),
      ]);
      expect(html).not.to.include("Invalid Date");
      // A relative age (#743) still carries the instant for the browser, with the viewer's day as the no-JS fallback.
      expect(html).to.include(
        '<time datetime="2026-10-13T03:46:54.000Z" data-local-age>2026-10-12</time>',
      );
    });
  });

  describe("SimpleFIN states", () => {
    it("empty state: a line and a primary button that open the Import hub's sync card (#737)", () => {
      const html = generateLiveConnectionsContent([]);
      expect(html).to.include("No bank connected.");
      const connect = html.match(/<a[^>]*data-testid="empty-state-action"[^>]*>/)[0];
      expect(connect).to.include("btn-primary");
      expect(connect).to.include('href="/api/import?option=sync"');
      expect(html).not.to.include('data-testid="simplefin-token-input"');
    });

    it("keeps the page out of HTMX history, so a pasted token is never cached", () => {
      const html = generateLiveConnectionsView({ connected: false, connections: [] });
      expect(html).to.match(/id="live-connections-content"[^>]*hx-history="false"/);
      expect(html).to.include('<script src="/live-connections-controller.js"></script>');
    });

    it("connected: SimpleFIN header with Sync now, Manage accounts and a Disconnect that gives its reason", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)]);
      expect(html).to.include('data-testid="simplefin-manage"');
      expect(html).to.include("Syncing…");
      const disconnect = html.match(/<button[^>]*data-testid="simplefin-disconnect"[^>]*>/s)[0];
      expect(disconnect).to.include(
        'hx-confirm="Disconnect SimpleFIN? You&#39;ll need a new setup token to reconnect."',
      );
      expect(disconnect).to.include('hx-disabled-elt="this"');
      expect(html).not.to.include('data-testid="simplefin-token-input"');
    });

    it("connected with nothing linked: points at Manage accounts", () => {
      const html = generateLiveConnectionsContent([], { connected: true });
      expect(html).to.include('data-testid="simplefin-manage"');
      expect(html).to.include("No accounts linked yet.");
    });

    it("summarizes a sync in an .alert-success, counting the accounts that synced", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [
          { accountId: 1, status: "connected", imported: 20, duplicates: 0, invalid: 0 },
          { accountId: 2, status: "connected", imported: 3, duplicates: 0, invalid: 0 },
          { accountId: 3, status: "error", imported: 0, duplicates: 0, invalid: 0, error: "x" },
        ] },
      });
      const result = html.match(/<div[^>]*data-testid="simplefin-sync-result"[^>]*>[^<]*/)[0];
      expect(result).to.include("alert-success");
      expect(result).to.include("Imported 23 transactions across 2 accounts.");
    });

    it("counts a failing account that still imported rows, so every transaction has its account", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [
          { accountId: 1, status: "connected", imported: 0, duplicates: 0, invalid: 0 },
          { accountId: 2, status: "error", imported: 5, duplicates: 0, invalid: 0, error: "stale" },
        ] },
      });
      expect(html).to.include("Imported 5 transactions across 2 accounts.");
    });

    it("says how many synced rows your rules categorized (#537)", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [
          { accountId: 1, status: "connected", imported: 4, categorized: 2, duplicates: 0, invalid: 0 },
          { accountId: 2, status: "connected", imported: 3, categorized: 1, duplicates: 0, invalid: 0 },
        ] },
      });
      expect(html).to.include("Imported 7 transactions across 2 accounts. 3 categorized by your rules.");
    });

    it("says how many synced rows their account's default category filed (#2686)", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [{ accountId: 1, status: "connected", imported: 4, categorized: 1, filedByAccountDefault: 2, duplicates: 0, invalid: 0 }] },
      });
      expect(html).to.include("Imported 4 transactions across 1 account. 1 categorized by your rules. 2 filed under their account's default category.");
    });

    it("leaves the rules out of the summary when no rule matched", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [{ accountId: 1, status: "connected", imported: 4, categorized: 0, duplicates: 0, invalid: 0 }] },
      });
      expect(html).not.to.include("categorized by your rules");
    });

    it("says how many synced rows have no category, linking to To sort over the synced days (#769, #2480)", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [
          { accountId: 1, status: "connected", imported: 4, uncategorized: 3, importedFrom: "2026-08-02", importedTo: "2026-10-30", duplicates: 0, invalid: 0 },
          { accountId: 2, status: "connected", imported: 3, uncategorized: 1, importedFrom: "2026-07-15", importedTo: "2026-10-01", duplicates: 0, invalid: 0 },
        ] },
      });
      expect(html).to.include("4 transactions have no category.");
      expect(html).to.include("Sort them →");
      expect(html).to.include("/api/categories?show=to-sort&amp;dateFrom=2026-07-15&amp;dateTo=2026-10-30");
    });

    it("leaves the no-category sentence out when every synced row has a category (#769)", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [{ accountId: 1, status: "connected", imported: 4, uncategorized: 0, duplicates: 0, invalid: 0 }] },
      });
      expect(html).not.to.include("no category");
    });

    it("reports synced rows that match CSV rows, with a link to them (#747)", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [
          { accountId: 1, status: "connected", imported: 4, duplicates: 0, invalid: 0, matchedCsv: 2 },
          { accountId: 2, status: "connected", imported: 3, duplicates: 0, invalid: 0, matchedCsv: 1 },
        ] },
      });
      expect(html).to.include("3 synced transactions also match rows you imported from CSV.");
      const link = html.match(/<a[^>]*data-testid="simplefin-sync-matched-csv"[^>]*>[^<]*<\/a>/)[0];
      expect(link).to.include("Check these for a double import.");
    });

    it("links the CSV matches to the transactions in the window the sync pulled (#747)", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: {
          window: { from: "2026-09-19", to: "2026-10-19" },
          accounts: [{ accountId: 1, status: "connected", imported: 4, duplicates: 0, invalid: 0, matchedCsv: 1 }],
        },
      });
      const link = html.match(/<a[^>]*data-testid="simplefin-sync-matched-csv"[^>]*>/)[0];
      expect(link).to.include('href="/api/transactions?dateFrom=2026-09-19&amp;dateTo=2026-10-19"');
    });

    it("says nothing about CSV matches when the count is zero", () => {
      const html = generateLiveConnectionsContent([makeConnection(1)], {
        syncResult: { accounts: [{ accountId: 1, status: "connected", imported: 4, duplicates: 0, invalid: 0, matchedCsv: 0 }] },
      });
      expect(html).not.to.include("match rows you imported from CSV");
      expect(html).not.to.include('data-testid="simplefin-sync-matched-csv"');
    });

    it("shows no success summary when nothing was linked or every account failed", () => {
      const failed = { accountId: 1, status: "error", imported: 0, duplicates: 0, invalid: 0, error: "x" };
      for (const accounts of [[], [failed]]) {
        const html = generateLiveConnectionsContent([makeConnection(1)], { syncResult: { accounts } });
        expect(html).not.to.include("simplefin-sync-result");
      }
    });
  });

  describe("generateSimpleFinMapping", () => {
    const mapping = {
      notices: [],
      rows: [
        { id: "SF-1", name: "Joint <Savings>", institution: "First Bank", balance: -1234.5, selectedAccountId: 7, suggested: true, guessedType: "credit" },
        { id: "SF 2", name: "Card", institution: null, balance: null, selectedAccountId: null, suggested: false, guessedType: "cash" },
        { id: "SF-3", name: "Linked", institution: null, balance: 5, selectedAccountId: 8, suggested: false, guessedType: "cash" },
      ],
      options: [
        { id: 7, name: "Savings" },
        { id: 8, name: "Visa" },
      ],
    };

    it("renders a row per account with name, institution, balance and account select with Skip", () => {
      const html = generateSimpleFinMapping(mapping);
      expect(html).to.include('data-testid="simplefin-map-row-SF-1"');
      expect(html).to.include("Joint &lt;Savings&gt;");
      expect(html).to.include("First Bank");
      expect(html).to.include("-$1,234.50");
      const select = html.match(/<select[^>]*data-testid="simplefin-map-select-SF-1"[^>]*>[\s\S]*?<\/select>/)[0];
      expect(select).to.include('name="account_id"');
      expect(select).to.match(/<option value=""[^>]*>Skip<\/option>/);
      expect(select).to.match(/<option value="7" selected>Savings<\/option>/);
      expect(select).to.include('<option value="8">Visa</option>');
      expect(html).to.match(/<input[^>]*type="hidden"[^>]*name="external_id"[^>]*value="SF-1"/);
      expect(html).to.include('data-testid="simplefin-link-and-sync"');
    });

    it("intro says new accounts are ready to create and that fi-fore skips what it already holds (#2173)", () => {
      const html = generateSimpleFinMapping(mapping);
      expect(html).to.include("Check the account for each one — new ones are ready to create — or Skip it.");
      expect(html).to.not.include("Pick the account each one belongs to");
      expect(html).to.include("Each sync brings in what your bank has that fi-fore doesn't already hold.");
    });

    it("asks only which account: no date field and no cutover anywhere (#2173)", () => {
      const html = generateSimpleFinMapping(mapping);
      expect(html).not.to.include('type="date"');
      expect(html.toLowerCase()).not.to.include("cutover");
      expect(html.match(/<\/th>/g)).to.have.length(4);
    });

    it("offers New account right after Skip", () => {
      const html = generateSimpleFinMapping(mapping);
      for (const id of ["SF-1", "SF 2", "SF-3"]) {
        const select = html.match(new RegExp(`<select[^>]*data-testid="simplefin-map-select-${id}"[^>]*>[\\s\\S]*?</select>`))[0];
        expect(select).to.match(/>Skip<\/option>\s*<option value="new"[^>]*>New account<\/option>/);
      }
    });

    it("renders hidden new-account fields: the SimpleFIN name, the guessed type, and the institution", () => {
      const html = generateSimpleFinMapping(mapping);
      const fields = html.match(/<div[^>]*data-testid="simplefin-new-account-SF-1"[^>]*>[\s\S]*?<\/div>/)[0];
      expect(fields).to.match(/^<div[^>]*\shidden[\s>]/);
      const name = fields.match(/<input[^>]*data-testid="simplefin-new-name-SF-1"[^>]*>/)[0];
      expect(name).to.include('name="new_name"');
      expect(name).to.include('value="Joint &lt;Savings&gt;"');
      expect(name).to.include('aria-label="New account name for Joint &lt;Savings&gt;"');
      const type = fields.match(/<select[^>]*data-testid="simplefin-new-type-SF-1"[^>]*>[\s\S]*?<\/select>/)[0];
      expect(type).to.include('name="new_type"');
      expect(type).to.include('<option value="credit" selected>Credit</option>');
      expect(type.match(/<option/g)).to.have.length(3);
      expect(html).to.match(/<input type="hidden" name="institution" value="First Bank">/);

      const cash = html.match(/<select[^>]*data-testid="simplefin-new-type-SF 2"[^>]*>[\s\S]*?<\/select>/)[0];
      expect(cash).to.include('<option value="cash" selected>Cash</option>');
      expect(cash).not.to.match(/value="(credit|investment)" selected/);
      expect(html.match(/<input type="hidden" name="institution" value="">/g)).to.have.length(2);
    });

    it("marks only a suggested match as suggested", () => {
      const html = generateSimpleFinMapping(mapping);
      expect(html.match(/data-testid="simplefin-suggested-[^"]+"/g)).to.deep.equal(['data-testid="simplefin-suggested-SF-1"']);
    });

    it("defaults an unmatched row to New account, its fields shown on load (#793)", () => {
      const html = generateSimpleFinMapping({
        ...mapping,
        rows: [{ id: "SF 2", name: "Card", institution: null, balance: null, selectedAccountId: null, suggested: false, guessedType: "cash", newAccount: { name: "Card", accountType: "cash" } }],
      });
      const select = html.match(/<select[^>]*data-testid="simplefin-map-select-SF 2"[^>]*>[\s\S]*?<\/select>/)[0];
      expect(select).to.match(/<option value="new"[^>]*selected>New account<\/option>/);
      expect(select).not.to.match(/<option value=""[^>]*selected[^>]*>Skip<\/option>/);
      expect(select).to.match(/<option value=""[^>]*>Skip<\/option>/);
      const fields = html.match(/<div[^>]*data-testid="simplefin-new-account-SF 2"[^>]*>[\s\S]*?<\/div>/)[0];
      expect(fields).not.to.match(/^<div[^>]*\shidden[\s>]/);
    });

    it("keeps New account's fields hidden for a row mapped to an existing account", () => {
      const html = generateSimpleFinMapping(mapping);
      const fields = html.match(/<div[^>]*data-testid="simplefin-new-account-SF-1"[^>]*>/)[0];
      expect(fields).to.match(/\shidden[\s>]/);
      const select = html.match(/<select[^>]*data-testid="simplefin-map-select-SF-1"[^>]*>[\s\S]*?<\/select>/)[0];
      expect(select).to.match(/<option value="7"[^>]* selected>Savings<\/option>/);
    });

    it("says in plain words what happened to a bank, escaped, not SimpleFIN's own text or code (#2300)", () => {
      const named = { ...mapping, connections: [{ id: "C1", name: "<b>First Bank</b>", accounts: [] }] };
      const html = generateSimpleFinMapping({ ...named, notices: [{ code: "con.auth", msg: "Authentication required", conn_id: "C1" }] });
      expect(html).to.match(/data-testid="simplefin-notice"[^>]*>\s*<span class="simplefin-notice-text">&lt;b&gt;First Bank&lt;\/b&gt; needs a new sign-in at SimpleFIN\./);
      expect(html).not.to.include("Authentication required");
      expect(html).not.to.include("con.auth");
      expect(html).not.to.match(/error code/i);
      const other = generateSimpleFinMapping({ ...named, notices: [{ code: "con.x", msg: "Raw provider text", conn_id: "C1" }] });
      expect(other).to.include("SimpleFIN couldn&#39;t bring in &lt;b&gt;First Bank&lt;/b&gt; this time.");
      expect(other).not.to.include("Raw provider text");
      const empty = generateSimpleFinMapping({ rows: [], options: [], notices: [{ code: "gen.x", msg: "Bank down." }] });
      expect(empty).to.include("data-testid=\"simplefin-notice\"");
      expect(empty).not.to.include("Bank down.");
    });

    it("offers Fix it at SimpleFIN and Import this bank by CSV instead with each notice (#2300)", () => {
      const html = generateSimpleFinMapping({ ...mapping, notices: [{ code: "con.auth", msg: "x" }] });
      expect(html).to.match(/<a [^>]*href="https:\/\/bridge\.simplefin\.org\/"[^>]*target="_blank"[^>]*data-testid="simplefin-notice-fix"[^>]*>Fix it at SimpleFIN<\/a>/);
      expect(html).to.match(/<a [^>]*href="\/api\/import\?option=csv"[^>]*data-testid="simplefin-notice-csv"[^>]*>Import this bank by CSV instead<\/a>/);
    });

    it("says a bank that isn't listed has to be added at SimpleFIN first, with the link and the other ways in (#2300)", () => {
      const html = generateSimpleFinMapping(mapping);
      const line = /<p[^>]*data-testid="simplefin-bank-missing"[\s\S]*?<\/p>/.exec(html)[0];
      expect(line).to.include("A bank that isn't listed has to be added at SimpleFIN first.");
      expect(line).to.include('href="https://bridge.simplefin.org/"');
      expect(line).to.include('href="/api/import?option=csv"');
      expect(line).to.include('href="/api/import?option=download"');
      const empty = generateSimpleFinMapping({ rows: [], options: [], notices: [] });
      expect(empty).to.include('data-testid="simplefin-bank-missing"');
    });

    it("shows the same message and ways on at first run, with first run's CSV page and no bank browser (#2300)", () => {
      const html = generateSimpleFinMapping({ ...mapping, notices: [{ code: "con.auth", msg: "x" }] }, "first-run");
      expect(html).to.include("needs a new sign-in at SimpleFIN.");
      expect(html).to.include('data-testid="simplefin-notice-fix"');
      expect(html).to.include('href="/first-run/csv"');
      expect(html).not.to.include("option=download");
      expect(html).to.include('data-testid="simplefin-bank-missing"');
    });

    it("hands the CSV link to the main window from the standalone Import window", () => {
      const html = generateSimpleFinMapping(mapping, undefined, true);
      expect(html).to.match(/data-action="show-in-main-window" data-path="\/api\/import\?standalone=true&option=csv"/);
    });

    describe("what SimpleFIN returned (#1466)", () => {
      const connections = [
        { id: "CON-A", name: "Capital One", accounts: [{ id: "ACT-1", name: "360 Checking" }] },
        { id: "CON-B", name: "Capital One <2>", accounts: [] },
      ];
      const notices = (html) =>
        [...html.matchAll(/<span class="simplefin-notice-text">([\s\S]*?)<\/span>/g)].map((m) =>
          m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
        );

      it("names the login or account each error is about, one warning per login (#739)", () => {
        const auth = { code: "con.auth", msg: "Authentication required" };
        const html = generateSimpleFinMapping({
          ...mapping,
          connections,
          notices: [
            { ...auth, conn_id: "CON-A" },
            { ...auth, conn_id: "CON-B" },
            { code: "act.failed", msg: "Account trouble", account_id: "ACT-1" },
            { code: "gen.x", msg: "Bank down." },
          ],
        });
        expect(notices(html)).to.deep.equal([
          "Capital One needs a new sign-in at SimpleFIN.",
          "Capital One &lt;2&gt; needs a new sign-in at SimpleFIN.",
          "SimpleFIN couldn&#39;t bring in 360 Checking this time.",
          "SimpleFIN couldn&#39;t bring in one of your banks this time.",
        ]);
      });

      it("lists each login by name with its accounts' names and ids, and says when a login returned none", () => {
        const html = generateSimpleFinMapping({ ...mapping, connections });
        const section = /<details[^>]*data-testid="simplefin-returned"[\s\S]*?<\/details>/.exec(html)[0];
        expect(section).to.include("<summary>What SimpleFIN returned</summary>");
        expect(section).to.include("Capital One");
        expect(section).to.include("360 Checking");
        expect(section).to.include("ACT-1");
        expect(section).to.include("Capital One &lt;2&gt;");
        expect(section).to.include("No accounts returned");
        expect(section).not.to.match(/\$/);
      });

      it("shows the login list even when SimpleFIN returned no accounts", () => {
        const html = generateSimpleFinMapping({ rows: [], options: [], notices: [], connections: [connections[1]] });
        expect(html).to.include('data-testid="simplefin-returned"');
      });
    });

    it("says so when SimpleFIN has no accounts", () => {
      const html = generateSimpleFinMapping({ rows: [], options: [], notices: [] });
      expect(html).to.include("SimpleFIN didn't return any accounts.");
    });
  });
  describe("sync freshness (#743)", () => {
    const NOW = new Date("2026-10-19T15:00:00Z");
    const render = (overrides = {}) => renderContent({ connected: true, connections: [makeConnection(7, overrides)], now: NOW });
    const syncButton = (html) => html.match(/<button[^>]*data-testid="simplefin-sync-now"[^>]*>/)[0];
    const isDisabled = (button) => /\sdisabled(?=[\s>])/.test(button);

    const usage = (count, hold = null) => ({ count, limit: 24, room: hold ? 0 : 24 - count, nextSlotAt: count ? "2026-10-20 12:00:00" : null, hold });
    const renderWith = (u, overrides = {}) =>
      renderContent({ connected: true, connections: [makeConnection(7, { last_synced_at: "2026-10-19 13:00:00", last_attempted_at: "2026-10-19 13:00:00" })], now: NOW, usage: u, ...overrides });
    const countLine = (html) => html.match(/<span[^>]*data-testid="simplefin-request-count"[^>]*>([\s\S]*?)<\/span>/)[1].replace(/\s+/g, " ").trim();

    describe("the request count beside Sync now (#2441)", () => {
      it("says how many times fi-fore asked SimpleFIN in the last 24 hours, against the 24 it expects", () => {
        expect(countLine(renderWith(usage(6)))).to.equal("fi-fore asked SimpleFIN 6 times in the last 24 hours. SimpleFIN expects 24 or fewer.");
      });

      it("says 1 time, not 1 times", () => {
        expect(countLine(renderWith(usage(1)))).to.include("asked SimpleFIN 1 time in the last 24 hours.");
      });

      it("describes Sync now with the count, so a screen reader hears it", () => {
        const html = renderWith(usage(6));

        expect(syncButton(html)).to.include('aria-describedby="simplefin-request-count"');
        expect(html).to.include('id="simplefin-request-count"');
      });

      it("keeps Sync now enabled inside fi-fore's 8-hour window: the click is the user's call", () => {
        const html = renderWith(usage(2));

        expect(isDisabled(syncButton(html))).to.equal(false);
        expect(html).not.to.include("every 8 hours");
      });

      it("disables Sync now at 24 and says why and when it opens", () => {
        const html = renderWith(usage(24, { reason: "limit", until: "2026-10-19 18:00:00", hours: 3 }));

        expect(isDisabled(syncButton(html))).to.equal(true);
        expect(countLine(html)).to.equal(
          "fi-fore asked SimpleFIN 24 times in the last 24 hours. SimpleFIN expects 24 or fewer, and past that it disables the token: you'd have to reconnect. Sync now opens in 3h.",
        );
      });

      it("disables Sync now after SimpleFIN's warning and says why and when it opens", () => {
        const html = renderWith(usage(6, { reason: "warning", until: "2026-10-20 12:00:00", hours: 21 }));

        expect(isDisabled(syncButton(html))).to.equal(true);
        expect(countLine(html)).to.equal(
          "fi-fore asked SimpleFIN 6 times in the last 24 hours. SimpleFIN sent a warning, and if requests go on it disables the token: you'd have to reconnect. Sync now opens in 21h.",
        );
      });

      it("shows the same line beside the Import hub's Sync now", () => {
        const html = renderWith(usage(24, { reason: "limit", until: "2026-10-19 18:00:00", hours: 3 }), { surface: "import" });
        const button = html.match(/<button[^>]*data-testid="import-hub-sync-now"[^>]*>/)[0];

        expect(button).to.include('aria-describedby="simplefin-request-count"');
        expect(isDisabled(button)).to.equal(true);
        expect(countLine(html)).to.include("Sync now opens in 3h.");
      });

      it("shows no Review and reconcile and no outcome table after a held sync on the Import hub", () => {
        const html = renderWith(usage(24, { reason: "limit", until: "2026-10-19 18:00:00", hours: 3 }), {
          surface: "import",
          syncResult: { accounts: [], held: { reason: "limit", until: "2026-10-19 18:00:00", hours: 3 } },
        });

        expect(html).to.include('data-testid="simplefin-sync-held"');
        expect(html).not.to.include('data-testid="import-review-and-reconcile"');
        expect(html).not.to.include('data-testid="last-synced-7"');
      });

      it("leaves the line out when the count wasn't read", () => {
        const html = renderWith(undefined);

        expect(html).not.to.include('data-testid="simplefin-request-count"');
        expect(isDisabled(syncButton(html))).to.equal(false);
      });
    });

    it("says Failed with its age when nothing has ever succeeded, instead of Never", () => {
      const html = render({ sync_status: "error", last_error: "Reconnect.", last_synced_at: null, last_attempted_at: "2026-10-19 14:00:00" });

      expect(html).to.match(/Failed <time datetime="[^"]+" data-local-age>/);
      expect(html).not.to.include("Never");
    });

    it("keeps the last success's age when a later attempt failed, so the cell never overstates", () => {
      const html = render({ sync_status: "error", last_synced_at: "2026-10-19 13:00:00", last_attempted_at: "2026-10-19 14:00:00" });

      expect(html).to.match(/<td data-testid="last-synced-7">\s*<time datetime="[^"]+" data-local-age>/);
      expect(html).not.to.include("Failed");
    });

    it("explains a skipped sync instead of reporting an import of zero transactions", () => {
      const html = generateSyncSummaryForTest({ accounts: [], skipped: { lastSyncedAt: "2026-10-19 13:00:00" } });

      expect(html).to.include('data-testid="simplefin-sync-skipped"');
      expect(html).to.include(
        "fi-fore checks SimpleFIN every 8 hours, so there's nothing new yet.",
      );
      expect(html).not.to.include("Imported");
      expect(html).not.to.include("alert-success");
    });

    it("explains a sync the request guard held, without asking SimpleFIN (#2441)", () => {
      const html = generateSyncSummaryForTest({ accounts: [], held: { reason: "limit", until: "2026-10-19 18:00:00", hours: 3 } });

      expect(html).to.include('data-testid="simplefin-sync-held"');
      expect(html.replace(/\s+/g, " ")).to.include("fi-fore didn't ask SimpleFIN: it's at the request limit. Sync now opens in 3h.");
      expect(html).not.to.include("Imported");
    });

    it("names SimpleFIN's warning as the reason a sync was held (#2441)", () => {
      const html = generateSyncSummaryForTest({ accounts: [], held: { reason: "warning", until: "2026-10-20 12:00:00", hours: 21 } });

      expect(html.replace(/\s+/g, " ")).to.include("fi-fore didn't ask SimpleFIN: SimpleFIN sent a warning. Sync now opens in 21h.");
    });
  });

  describe("inside the Import hub (#735)", () => {
    const NOW = new Date("2026-10-19T15:00:00Z");
    const hub = (connections, overrides = {}) =>
      renderContent({ connected: true, connections, surface: "import", now: NOW, ...overrides });

    it("shows the token form while not connected", () => {
      const html = renderContent({ connected: false, connections: [], surface: "import" });
      expect(html).to.include('data-testid="simplefin-token-input"');
      expect(html).to.include('data-testid="simplefin-connect"');
    });

    it("says not synced yet when no account has synced", () => {
      const html = hub([makeConnection(1, { last_synced_at: null })]);
      expect(html).to.include("SimpleFIN hasn't synced yet");
    });

    it("shows a recent sync as an age and an older one as its date", () => {
      const recent = hub([makeConnection(1, { last_synced_at: "2026-10-17 09:00:00" })]);
      expect(recent).to.match(/SimpleFIN last synced <time [^>]*data-local-age/);

      const older = hub([makeConnection(1, { last_synced_at: "2026-09-01 09:00:00" })]);
      expect(older).to.match(/SimpleFIN last synced <time [^>]*data-local-date/);
    });

    it("names the latest sync across accounts", () => {
      const html = hub([
        makeConnection(1, { last_synced_at: "2026-09-01 09:00:00" }),
        makeConnection(2, { last_synced_at: "2026-10-18 09:00:00" }),
      ]);
      expect(html).to.match(/last synced <time datetime="2026-10-18T09:00:00.000Z"/);
    });

    it("offers Review and reconcile only after a sync that imported", () => {
      const imported = { accounts: [{ accountId: 1, imported: 2, status: "connected" }] };
      expect(hub([makeConnection(1)], { syncResult: imported })).to.include('data-testid="import-review-and-reconcile"');
      expect(hub([makeConnection(1)])).to.not.include('data-testid="import-review-and-reconcile"');
      const skipped = { accounts: [], skipped: { lastSyncedAt: "2026-10-19 13:00:00" } };
      expect(hub([makeConnection(1)], { syncResult: skipped })).to.not.include('data-testid="import-review-and-reconcile"');
    });

    it("keeps the standalone window's links in the main window", () => {
      const imported = { accounts: [{ accountId: 1, imported: 2, status: "connected" }] };
      const html = hub([makeConnection(1, { sync_status: "error", last_error: "Reconnect." })], { syncResult: imported, standalone: true });
      expect(html).to.match(/data-action="show-in-main-window" data-path="\/days\?tab=review"/);
      expect(html).to.match(/data-action="show-in-main-window" data-path="\/api\/live-connections"/);
      expect(html).to.include('href="/api/import?standalone=true&option=csv"');
    });
  });
});
