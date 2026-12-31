const { expect } = require("chai");

const { renderSimpleFinProblems, renderAccountProblem } = require("../../dist/views/components/SimpleFinProblem");
const { SimpleFinNetworkError, SimpleFinResponseError } = require("../../dist/adapters/SimpleFinClient");
const {
  SIMPLEFIN_REVOKED_ERROR,
  SIMPLEFIN_NO_TOKEN_ERROR,
  SIMPLEFIN_UNREADABLE_ERROR,
  SIMPLEFIN_PAYMENT_ERROR,
  SIMPLEFIN_DAMAGED_TOKEN_ERROR,
  simpleFinProblemKind,
} = require("../../dist/models/SimpleFinProblem");

const BRIDGE = "https://bridge.simplefin.org/";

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
  sfin_url: null,
  org_url: null,
  ...overrides,
});

const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
const externalAnchors = (html) => [...html.matchAll(/<a [^>]*target="_blank"[^>]*>/g)].map((m) => m[0]);

describe("SimpleFIN problems: each says what SimpleFIN reported and links to its fix (#2475)", () => {
  describe("simpleFinProblemKind", () => {
    it("reads a sign-in, lost access, an unpaid subscription and an account error from the stored link", () => {
      expect(simpleFinProblemKind(link({}))).to.equal(null);
      expect(simpleFinProblemKind(link({ sync_status: "needs_reauth", last_error: "SimpleFIN: Authentication required" }))).to.equal("reauth");
      for (const message of [SIMPLEFIN_REVOKED_ERROR, SIMPLEFIN_NO_TOKEN_ERROR, SIMPLEFIN_UNREADABLE_ERROR]) {
        expect(simpleFinProblemKind(link({ sync_status: "error", last_error: message })), message).to.equal("access");
      }
      expect(simpleFinProblemKind(link({ sync_status: "error", last_error: SIMPLEFIN_PAYMENT_ERROR }))).to.equal("payment");
      expect(simpleFinProblemKind(link({ sync_status: "error", last_error: "Card ending 1234 was closed" }))).to.equal("account");
    });

    it("keeps reading rows stored before: each message is the text sync has always written", () => {
      expect(SIMPLEFIN_REVOKED_ERROR).to.equal("SimpleFIN access was revoked. Disconnect and connect a new token.");
      expect(SIMPLEFIN_NO_TOKEN_ERROR).to.equal("No SimpleFIN token is saved. Connect a new token.");
      expect(SIMPLEFIN_UNREADABLE_ERROR).to.equal("Reconnect: this computer can't read the saved SimpleFIN token.");
      expect(SIMPLEFIN_PAYMENT_ERROR).to.equal("Your SimpleFIN subscription needs renewing.");
      expect(SIMPLEFIN_DAMAGED_TOKEN_ERROR).to.equal("The saved SimpleFIN token is damaged. Disconnect and connect a new token.");
      expect(simpleFinProblemKind(link({ sync_status: "error", last_error: SIMPLEFIN_DAMAGED_TOKEN_ERROR }))).to.equal("access");
    });

    it("a sync that failed as a whole, SimpleFIN unreachable or erroring, is one to retry, not an account's", () => {
      const messages = [
        "Sync failed. Try again later.",
        new SimpleFinNetworkError().message,
        new SimpleFinResponseError().message,
        "SimpleFIN returned an error (HTTP 503). Try again later.",
        "Couldn't reach SimpleFIN. Your token may not have been used — try again.",
      ];
      for (const message of messages) {
        expect(simpleFinProblemKind(link({ sync_status: "error", last_error: message })), message).to.equal("retry");
      }
    });

    it("an account's own error that asks to try again stays that account's", () => {
      expect(simpleFinProblemKind(link({ sync_status: "error", last_error: "First Bank is down for maintenance. Please try again." }))).to.equal("account");
    });
  });

  describe("a whole sync's failure", () => {
    it("shows once for every account it hit, with no SimpleFIN Bridge link", () => {
      const message = "Couldn't reach SimpleFIN. Try again later.";
      const html = renderSimpleFinProblems(
        [1, 2, 3].map((id) => link({ account_id: id, sync_status: "error", last_error: message })),
        {},
      );
      expect(html.match(/data-problem="retry"/g)).to.have.length(1);
      expect(html).to.include("SimpleFIN sync failed: <q>Couldn&#39;t reach SimpleFIN. Try again later.</q>");
      expect(html).to.not.include("bridge.simplefin.org");
    });

    it("an unexpected failure reads as one sentence, not \"sync failed\" twice", () => {
      const html = renderSimpleFinProblems([link({ sync_status: "error", last_error: "Sync failed. Try again later." })], {});
      expect(html).to.include("SimpleFIN sync failed. Try again later.");
      expect(html).to.not.include("<q>Sync failed");
    });
  });

  describe("beside the account rows", () => {
    it("leaves a sign-in and an account's error to their rows, and keeps what every account shares", () => {
      const html = renderSimpleFinProblems(
        [
          link({ account_id: 1, sync_status: "needs_reauth" }),
          link({ account_id: 2, sync_status: "error", last_error: "Card ending 1234 was closed" }),
          link({ account_id: 3, sync_status: "error", last_error: SIMPLEFIN_REVOKED_ERROR }),
        ],
        { rowsShown: true, unlinkedCount: 1 },
      );
      expect(html).to.not.include('data-problem="reauth"');
      expect(html).to.not.include('data-problem="account"');
      expect(html).to.include('data-problem="access"');
      expect(html).to.include('data-problem="unlinked"');
    });
  });

  describe("renderSimpleFinProblems", () => {
    it("renders nothing when SimpleFIN reported no problem", () => {
      expect(renderSimpleFinProblems([link({})], {})).to.equal("");
    });

    it("a login that needs signing in again names the bank and links to Reconnect at SimpleFIN Bridge", () => {
      const html = renderSimpleFinProblems([link({ sync_status: "needs_reauth", sfin_url: "https://beta-bridge.simplefin.org/my/conn/1" })], {});
      expect(html).to.include('data-problem="reauth"');
      expect(html).to.include("SimpleFIN can't reach First Bank. Sign in again at SimpleFIN Bridge.");
      expect(html).to.match(/<a [^>]*href="https:\/\/beta-bridge\.simplefin\.org\/my\/conn\/1"[^>]*>Reconnect at SimpleFIN Bridge<\/a>/);
    });

    it("one login's accounts share one sign-in notice", () => {
      const html = renderSimpleFinProblems(
        [link({ sync_status: "needs_reauth" }), link({ account_id: 8, external_account_id: "ACT-SAV", account_name: "Savings", sync_status: "needs_reauth" })],
        {},
      );
      expect(html.match(/data-problem="reauth"/g)).to.have.length(1);
    });

    it("lost access links to a new setup token at SimpleFIN Bridge, then the SimpleFIN connection page to paste it", () => {
      const html = renderSimpleFinProblems(
        [link({ sync_status: "error", last_error: SIMPLEFIN_REVOKED_ERROR }), link({ account_id: 8, sync_status: "error", last_error: SIMPLEFIN_REVOKED_ERROR })],
        {},
      );
      expect(html.match(/data-problem="access"/g)).to.have.length(1);
      expect(html).to.include("SimpleFIN no longer accepts fi-fore's access.");
      expect(html).to.match(new RegExp(`<a [^>]*href="${BRIDGE}"[^>]*>Get a new setup token at SimpleFIN Bridge</a>`));
      expect(html).to.match(/<a [^>]*href="\/api\/live-connections#simplefin-new-token"[^>]*>Paste it in SimpleFIN connection<\/a>/);
    });

    it("on the SimpleFIN connection page, Paste it jumps to the token form there", () => {
      const html = renderSimpleFinProblems([link({ sync_status: "error", last_error: SIMPLEFIN_NO_TOKEN_ERROR })], { onConnectionPage: true });
      expect(html).to.match(/<a href="#simplefin-new-token"[^>]*>Paste it in SimpleFIN connection<\/a>/);
    });

    it("an unpaid subscription links to SimpleFIN Bridge", () => {
      const html = renderSimpleFinProblems([link({ sync_status: "error", last_error: SIMPLEFIN_PAYMENT_ERROR })], {});
      expect(html).to.include('data-problem="payment"');
      expect(html).to.include("SimpleFIN Bridge says the subscription needs paying.");
      expect(html).to.match(new RegExp(`<a [^>]*href="${BRIDGE}"[^>]*>Open SimpleFIN Bridge</a>`));
    });

    it("an account error quotes SimpleFIN whole, names the login and account, and opens that login at SimpleFIN Bridge", () => {
      const html = renderSimpleFinProblems(
        [link({ sync_status: "error", last_error: "Card <1234> was closed", sfin_url: "https://bridge.simplefin.org/my/conn/9" })],
        {},
      );
      expect(html).to.include('data-problem="account"');
      expect(html).to.include("First Bank · Joint Checking");
      expect(html).to.include("Card &lt;1234&gt; was closed");
      expect(html).to.match(/<a [^>]*href="https:\/\/bridge\.simplefin\.org\/my\/conn\/9"[^>]*>Open at SimpleFIN Bridge<\/a>/);
    });

    it("SimpleFIN accounts not linked here link to Manage accounts", () => {
      const html = renderSimpleFinProblems([link({})], { unlinkedCount: 2 });
      expect(html).to.include('data-problem="unlinked"');
      expect(html).to.include("2 SimpleFIN accounts aren't linked to an account here.");
      expect(html).to.match(/<a [^>]*href="\/api\/live-connections\?manage=accounts"[^>]*>Link them<\/a>/);
      expect(renderSimpleFinProblems([], { unlinkedCount: 1 })).to.include("1 SimpleFIN account isn't linked to an account here.");
    });

    it("skips a closed account's link, which isn't synced", () => {
      expect(renderSimpleFinProblems([link({ sync_status: "error", last_error: "gone", account_closed_on: "2026-11-01" })], {})).to.equal("");
    });

    it("external links open in a new tab and go only to SimpleFIN's hosts or the bank's https site", () => {
      const html = renderSimpleFinProblems(
        [
          link({ sync_status: "needs_reauth", sfin_url: "https://evil.example/simplefin", org_url: "javascript:alert(1)" }),
          link({ account_id: 9, external_connection_id: "CON-2", sync_status: "error", last_error: "x", sfin_url: "http://bridge.simplefin.org/x" }),
          link({ account_id: 10, external_connection_id: "CON-3", sync_status: "error", last_error: SIMPLEFIN_PAYMENT_ERROR }),
        ],
        {},
      );
      for (const anchor of externalAnchors(html)) {
        expect(anchor).to.include('rel="noopener noreferrer"');
        expect(anchor).to.match(/aria-label="[^"]*\(opens in a new tab\)"/);
      }
      const external = hrefs(html).filter((href) => href.startsWith("http"));
      expect(external.length).to.be.greaterThan(0);
      for (const href of external) expect(href.startsWith("https://bridge.simplefin.org/") || href.startsWith("https://beta-bridge.simplefin.org/"), href).to.equal(true);
    });

    it("keeps app links in the main window from the Import window", () => {
      const html = renderSimpleFinProblems([link({})], { unlinkedCount: 1, standalone: true });
      expect(html).to.include('data-action="show-in-main-window"');
    });
  });

  describe("renderAccountProblem: one account's row", () => {
    it("says only an error SimpleFIN reported for that account; what all accounts share stays in the list", () => {
      expect(renderAccountProblem(link({}))).to.equal("");
      expect(renderAccountProblem(link({ sync_status: "error", last_error: "Card ending 1234 was closed" }))).to.include("Open at SimpleFIN Bridge");
      expect(renderAccountProblem(link({ sync_status: "error", last_error: SIMPLEFIN_PAYMENT_ERROR }))).to.equal("");
      expect(renderAccountProblem(link({ sync_status: "error", last_error: SIMPLEFIN_REVOKED_ERROR }))).to.equal("");
    });
  });
});
