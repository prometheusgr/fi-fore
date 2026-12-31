const { expect } = require("chai");
const {
  renderAccountSummaryPanel,
} = require("../../dist/views/components/AccountSummaryPanel");
const { buildAccountSummary } = require("../../dist/utils/accountSummary");

const TODAY = "2026-12-14";

function account(id, name, type, balance) {
  return { id, name, account_type: type, transaction_count: 1, total_balance: balance };
}

function groupHtml(html, type) {
  const start = html.indexOf(`data-testid="account-summary-group-${type}"`);
  const end = html.indexOf("account-summary-group-", start + 30);
  return html.slice(start, end === -1 ? undefined : end);
}

describe("renderAccountSummaryPanel (#1073)", () => {
  const summary = buildAccountSummary([
    account(1, "Checking", "cash", 1200),
    account(2, "Overdrawn <b>", "cash", -25),
    account(3, "Visa", "credit", -450),
    account(4, "Brokerage", "investment", 9000),
  ]);
  const html = renderAccountSummaryPanel(summary, { today: TODAY });

  it("renders each group as a <details> with its total in the summary", () => {
    for (const [type, label] of [["cash", "Cash"], ["credit", "Cards"], ["investment", "Investment"]]) {
      const group = groupHtml(html, type);
      expect(group, type).to.match(/^data-testid="account-summary-group-[a-z]+"/);
      expect(html).to.match(new RegExp(`<details[^>]*data-testid="account-summary-group-${type}"`));
      expect(group, type).to.include(`>${label}<`);
    }
    expect(groupHtml(html, "cash")).to.include(">$1,175<");
    expect(groupHtml(html, "investment")).to.include(">$9,000<");
  });

  it("shows whole dollars on rows and totals and keeps cents in the tooltips (#1598)", () => {
    const cents = renderAccountSummaryPanel(buildAccountSummary([account(1, "Checking", "cash", 995.5)]), { today: TODAY });
    expect(cents).to.match(/class="account-summary-amount"[^>]*>\$996</);
    expect(cents).to.not.match(/>\$995\.50</);
    expect(cents).to.match(/title="Cash \$995\.50 · /);
    expect(cents).to.match(/data-testid="account-summary-card-1"[\s\S]*Balance \$995\.50 · /);
  });

  it("ends the group header and each row with the amount, chevron before the label (#1598)", () => {
    const summaryTag = /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(groupHtml(html, "cash"))[1];
    expect(summaryTag).to.match(/account-summary-amount[^>]*>[^<]*<\/span><\/span>$/);
    expect(summaryTag.indexOf("account-summary-chevron")).to.be.greaterThan(-1);
    expect(summaryTag.indexOf("account-summary-chevron")).to.be.lessThan(summaryTag.indexOf("account-summary-label"));
    const row = /<a[^>]*data-testid="account-summary-row-1"[^>]*>([\s\S]*?)<\/a>/.exec(html)[1];
    expect(row).to.match(/account-summary-amount[^>]*>[^<]*<\/span>$/);
  });

  it("names the balance basis in each group's title", () => {
    expect(html.match(/title="[^"]*Latest bank statement balance where one is imported, otherwise from transactions[^"]*"/g)).to.have.length(3);
    expect(groupHtml(html, "cash")).to.match(/title="Cash \$1,175\.00 · Latest bank statement balance where one is imported, otherwise from transactions/);
  });

  it("does not show a visible balance-basis callout", () => {
    expect(html).to.not.include("account-summary-basis");
  });

  it("links each account row to Transactions filtered by account id", () => {
    const row = /<a[^>]*data-testid="account-summary-row-3"[^>]*>/.exec(html)[0];
    expect(row).to.include('href="/api/transactions?accountId=3"');
    expect(row).to.include('hx-get="/api/transactions?accountId=3"');
    expect(row).to.include('hx-target="#main"');
    expect(row).to.include('hx-push-url="true"');
  });

  it("names each row's full account name in its card, since the sidebar truncates long names", () => {
    expect(html).to.match(/data-testid="account-summary-card-1"[\s\S]*?>Checking</);
    expect(html).to.match(/data-testid="account-summary-card-2"[\s\S]*?>Overdrawn &lt;b&gt;</);
  });

  it("keeps a credit balance owed neutral but signed", () => {
    const credit = groupHtml(html, "credit");
    expect(credit).to.include(">-$450<");
    expect(credit).to.not.include("is-below-zero");
  });

  it("keeps a cash balance below 0 neutral but signed; the flag carries the alarm (#1600)", () => {
    const cash = groupHtml(html, "cash");
    expect(cash).to.match(/class="account-summary-amount"[^>]*>-\$25</);
    expect(cash).to.not.include("is-below-zero");
    expect(cash).to.match(/<a[^>]*class="account-summary-flag is-danger"[^>]*data-testid="account-summary-flag-2"[^>]*title="Below zero"/);
  });

  it("escapes account names", () => {
    expect(html).to.include("Overdrawn &lt;b&gt;");
    expect(html).to.not.include("Overdrawn <b>");
  });

  it("uses right-aligned tabular figures for money", () => {
    expect(html).to.not.match(/\son(click|change|toggle)=/i);
    expect(html).to.include('class="account-summary-amount"');
  });

  it("shows a group with no accounts as a total without an expander", () => {
    const only = renderAccountSummaryPanel(buildAccountSummary([account(1, "Checking", "cash", 5)]), { today: TODAY });
    expect(only).to.match(/<div[^>]*data-testid="account-summary-group-credit"/);
    expect(only).to.not.match(/<details[^>]*data-testid="account-summary-group-credit"/);
  });

  it("shows one empty-state line pointing at account setup when there are no accounts", () => {
    const empty = renderAccountSummaryPanel(buildAccountSummary([]), { today: TODAY });
    expect(empty).to.include('data-testid="empty-state"');
    expect(empty).to.include('href="/api/accounts"');
    expect(empty).to.not.include("account-summary-group-");
    expect(empty).to.not.include("$0.00");
    // The sidebar sits beside every page's own primary action.
    expect(empty).to.not.include("btn-primary");
  });
});

describe("account card: how each account updates, with its action (#1440, #2382)", () => {
  const { pinTimezone } = require("../helpers/pinTimezone");
  pinTimezone("America/New_York");

  const csv = { source: "csv", provider: null, bankName: "Ally Bank", action: "import-csv" };
  const base = {
    id: 1,
    name: "Rainy Day Savings",
    balance: 1234.56,
    statementDate: null,
    lastTransactionDate: "2026-12-06",
    lastPulledAt: "2026-12-07 15:00:00",
    source: null,
    attention: null,
    update: csv,
  };

  function render(row, options = {}) {
    const summary = { hasAccounts: true, groups: [{ type: "cash", total: row.balance, accounts: [row] }] };
    return renderAccountSummaryPanel(summary, { today: TODAY, ...options });
  }

  function item(html, id = 1) {
    const start = html.lastIndexOf("<li", html.indexOf(`account-summary-row-${id}`));
    return html.slice(start, html.indexOf("</li>", start));
  }

  function card(html, id = 1) {
    const match = new RegExp(`<div[^>]*data-testid="account-summary-card-${id}"[^>]*>([\\s\\S]*?)</div>\\s*</li>`).exec(html);
    return match && match[0];
  }

  it("puts a source glyph button after the flag gutter, before the row link, naming the source", () => {
    const html = item(render(base));
    const glyph = /<button[^>]*data-testid="account-summary-source-1"[^>]*>[\s\S]*?<\/button>/.exec(html)[0];
    expect(glyph).to.include('type="button"');
    expect(glyph).to.include('data-action="open-account-card"');
    expect(glyph).to.include('title="CSV import"');
    expect(glyph).to.include('aria-label="Rainy Day Savings: CSV import"');
    expect(glyph).to.include('aria-expanded="false"');
    expect(glyph).to.include('aria-controls="account-card-1"');
    expect(glyph).to.match(/<svg[^>]*width="14"[^>]*height="14"/);
    expect(html.indexOf("account-summary-source-1")).to.be.lessThan(html.indexOf("account-summary-row-1"));
  });

  it("names SimpleFIN and the bank website in the glyph", () => {
    expect(render({ ...base, update: { ...csv, source: "sync", provider: "simplefin", action: "sync" } })).to.include('title="SimpleFIN"');
    expect(render({ ...base, update: { ...csv, source: "bank-site", action: "bank-site" } })).to.include('title="Bank website"');
  });

  it("drops the row's native tooltip: the card carries its facts", () => {
    expect(render(base)).to.not.match(/data-testid="account-summary-row-1"[^>]*title=/);
  });

  it("shows a bank icon in the row when the account has a bank name (#2773)", () => {
    const html = item(render(base));
    const row = /<a[^>]*data-testid="account-summary-row-1"[^>]*>([\s\S]*?)<\/a>/.exec(html)[1];
    expect(row).to.include('class="bank-icon"');
    expect(row).to.include("<svg");
    const iconIdx = row.indexOf("bank-icon");
    const nameIdx = row.indexOf("account-summary-name");
    expect(iconIdx, "icon before name").to.be.lessThan(nameIdx);
  });

  it("shows a bank icon in the account card source line (#2773)", () => {
    const html = card(render(base));
    expect(html).to.include('class="bank-icon"');
  });

  it("shows a letter avatar for an unrecognized bank (#2773)", () => {
    const row = render({ ...base, update: { ...csv, bankName: "Podunk Savings" } });
    expect(row).to.include('class="bank-icon bank-icon-letter"');
    expect(row).to.include(">P<");
  });

  it("omits the bank icon when there is no bank name (#2773)", () => {
    const row = item(render({ ...base, update: { ...csv, bankName: null } }));
    expect(row).to.not.include("bank-icon");
  });

  it("renders a hidden card after the row: name, source with bank, last import age, newest transaction, balance basis", () => {
    const html = card(render(base));
    expect(html, "card").to.not.equal(null);
    expect(html).to.match(/<div[^>]*class="account-card"[^>]*id="account-card-1"[^>]*role="group"[^>]*aria-label="Rainy Day Savings"[^>]*hidden/);
    expect(html).to.include(">Rainy Day Savings<");
    expect(html).to.include("CSV import · Ally Bank");
    expect(html).to.match(/Last imported <time datetime="2026-12-07T15:00:00.000Z" data-local-age>/);
    expect(html).to.include("Newest transaction Dec 6");
    expect(html).to.include("Balance $1,234.56 · from transactions");
  });

  it("says a synced account was last synced, the statement basis, no transactions and never imported", () => {
    expect(card(render({ ...base, source: "simplefin", update: { ...csv, source: "sync", provider: "simplefin", action: "sync" } }))).to.include("SimpleFIN synced <time");
    expect(card(render({ ...base, statementDate: "2026-11-30 00:00:00" }))).to.include("Balance $1,234.56 · bank statement of Nov 30");
    expect(card(render({ ...base, lastTransactionDate: null }))).to.include("No transactions yet");
    expect(card(render({ ...base, lastPulledAt: null }))).to.include("Never imported");
    expect(card(render({ ...base, lastPulledAt: null, update: { ...csv, source: "sync", provider: "simplefin", action: "sync" } }))).to.include("SimpleFIN hasn't synced yet").and.not.include("Never imported");
  });

  it("adds the year to a day from another year than the household's today", () => {
    const html = card(render({ ...base, statementDate: "2025-06-30", lastTransactionDate: "2025-07-02" }, { today: "2026-12-14" }));
    expect(html).to.include("bank statement of Jun 30, 2025");
    expect(html).to.include("Newest transaction Jul 2, 2025");
    expect(card(render({ ...base, statementDate: "2026-11-30" }, { today: "2026-12-14" }))).to.include("bank statement of Nov 30<");
  });

  it("offers Import CSV at the account's CSV option", () => {
    expect(card(render(base))).to.match(/<a href="\/api\/import\?option=csv&(amp;)?select=1"[^>]*class="btn btn-secondary btn-sm"[^>]*data-testid="account-summary-card-action-1"[^>]*hx-get="\/api\/import\?option=csv&(amp;)?select=1"[^>]*>Import CSV</);
  });

  it("offers Open bank site, Reconnect and Sync, each to its page", () => {
    expect(card(render({ ...base, update: { ...csv, source: "bank-site", action: "bank-site" } }))).to.match(/href="\/api\/import\?option=download&(amp;)?account=1"[^>]*>Open bank site</);
    expect(card(render({ ...base, update: { ...csv, source: "sync", action: "reconnect" } }))).to.match(/href="\/api\/live-connections"[^>]*>Reconnect SimpleFIN</);
    expect(card(render({ ...base, update: { ...csv, source: "sync", action: "sync" } }))).to.match(/href="\/api\/import"[^>]*>Sync with SimpleFIN</);
  });

  it("disables Sync while the request guard holds, with its reason (#2441)", () => {
    const html = card(render({ ...base, update: { ...csv, source: "sync", provider: "simplefin", action: "sync" } }, { hoursUntilNextSync: 23 }));
    expect(html).to.match(/<button type="button" class="btn btn-secondary btn-sm"[^>]*disabled[^>]*aria-describedby="account-card-1-reason"[^>]*>SimpleFIN sync in 23h</);
    expect(html).to.match(/id="account-card-1-reason"[^>]*data-testid="account-summary-card-action-1-disabled-reason"[^>]*>Held so SimpleFIN doesn&#39;t disable the token</);
  });

  it("carries the window's end and a ready Sync link, so an open card can re-enable (#2396)", () => {
    const html = card(render({ ...base, update: { ...csv, source: "sync", provider: "simplefin", action: "sync" } }, { hoursUntilNextSync: 23, now: new Date("2026-12-14T10:00:00Z") }));
    expect(html).to.match(/data-sync-ready-at="1797325200000"/);
    expect(html).to.match(/<a href="\/api\/import"[^>]*data-sync-ready[^>]*hidden[^>]*>Sync with SimpleFIN</);
  });

  it("opens the Import window on desktop with the card's action (#2396)", () => {
    expect(card(render(base))).to.match(/<a href="[^"]*"[^>]*data-import-window-url="\/api\/import\?standalone=true&(amp;)?option=csv&(amp;)?select=1"/);
  });

  it("keeps Reconnect and the hand imports enabled inside the sync window", () => {
    expect(card(render(base, { hoursUntilNextSync: 23 }))).to.not.include("disabled");
    expect(card(render(base, { hoursUntilNextSync: 23 }))).to.not.include("data-sync-ready");
    expect(card(render({ ...base, update: { ...csv, source: "sync", action: "reconnect" } }, { hoursUntilNextSync: 23 }))).to.not.include("disabled");
  });

  it("states why the account is flagged in the card", () => {
    const stale = { reason: "old", tone: "attention", word: "Not updated in 6 days", belowZero: false };
    expect(card(render({ ...base, attention: stale }))).to.match(/class="account-card-line is-attention"[^>]*>[\s\S]*Last imported/);
    const reauth = { ...stale, reason: "reauth", word: "Needs a new SimpleFIN sign-in" };
    expect(card(render({ ...base, attention: reauth }))).to.include("Needs a new SimpleFIN sign-in");
    const reauthBelow = card(render({ ...base, attention: { ...reauth, word: "Needs a new SimpleFIN sign-in · below zero", belowZero: true } }));
    expect(reauthBelow.match(/below zero/gi)).to.have.length(1);
    const below = { ...stale, reason: "below-zero", tone: "danger", word: "Below zero", belowZero: true };
    expect(card(render({ ...base, attention: below }))).to.match(/class="account-card-line is-danger"[^>]*>[\s\S]*Below zero/);
  });

  it("names the live provider in the wait reason", () => {
    const html = card(render({ ...base, update: { ...csv, source: "sync", provider: "acme", action: "sync" } }, { hoursUntilNextSync: 5 }));
    expect(html).to.include(">Held so acme doesn&#39;t disable the token<");
  });

  it("describes the row link by its card, so focusing the row reads what opened", () => {
    expect(render(base)).to.match(/class="account-summary-row"[^>]*aria-describedby="account-card-1-facts"/);
    expect(render(base)).to.match(/<div class="account-card-facts" id="account-card-1-facts">/);
    expect(render(base, { idPrefix: "more-" })).to.match(/class="account-summary-row"[^>]*aria-describedby="more-account-card-1-facts"/);
  });

  it("prefixes the ids of the phone menu's copy", () => {
    const html = render(base, { idPrefix: "more-" });
    expect(html).to.include('id="more-account-card-1"');
    expect(html).to.include('aria-controls="more-account-card-1"');
  });

  it("escapes the name in the card and the glyph", () => {
    const html = render({ ...base, name: 'Joint "<b>"' });
    expect(html).to.include('aria-label="Joint &quot;&lt;b&gt;&quot;: CSV import"');
    expect(html).to.not.include("<b>");
  });
});

describe("account flags (#1600)", () => {
  const today = new Date(2026, 10, 20, 12, 0, 0);
  const fresh = { last_transaction_date: "2026-11-19", last_imported_date: "2026-11-20 08:00:00", last_synced_at: null, source: null, sync_status: null };
  const status = (id, overrides = {}) => ({ account_id: id, account_name: `A${id}`, account_type: "cash", ...fresh, ...overrides });
  const summary = buildAccountSummary(
    [
      account(1, "Chase Checking", "cash", 100),
      account(2, "Quiet Savings", "cash", 50),
      account(3, "Overdrawn", "cash", -20),
      account(4, "Visa", "credit", -450),
    ],
    [status(1, { last_imported_date: "2026-11-08 08:00:00" }), status(2), status(3), status(4)],
    today,
  );
  const html = renderAccountSummaryPanel(summary, { today: TODAY });

  function flag(id) {
    const match = new RegExp(`<a[^>]*data-testid="account-summary-flag-${id}"[^>]*>[\\s\\S]*?</a>`).exec(html);
    return match && match[0];
  }

  it("puts a glyph link on an account that needs attention, outside the row link", () => {
    const stale = flag(1);
    expect(stale).to.include('aria-label="Import CSV Chase Checking: not updated in 12 days"');
    expect(stale).to.include('title="Not updated in 12 days"');
    expect(stale).to.match(/href="\/api\/import\?option=csv&(amp;)?select=1"/);
    expect(stale).to.match(/hx-get="\/api\/import\?option=csv&(amp;)?select=1"/);
    expect(stale).to.include("is-attention");
    expect(stale).to.include("⚠");
    const start = html.lastIndexOf("<li", html.indexOf("account-summary-flag-1"));
    const item = html.slice(start, html.indexOf("</li>", start));
    expect(item.indexOf("account-summary-flag-1")).to.be.lessThan(item.indexOf("account-summary-row-1"));
    expect(item).to.not.match(/<a[^>]*account-summary-row-1[\s\S]*account-summary-flag-1/);
  });

  it("carries the Import window page for desktop on the flag's link (#2396)", () => {
    expect(flag(1)).to.match(/data-import-window-url="\/api\/import\?standalone=true&(amp;)?option=csv&(amp;)?select=1"/);
  });

  describe("a synced account inside the sync window (#2396)", () => {
    const synced = buildAccountSummary(
      [account(1, "Chase Checking", "cash", 100)],
      [status(1, { last_imported_date: "2026-11-08 08:00:00", source: "simplefin", sync_status: "connected" })],
      today,
    );
    const waiting = renderAccountSummaryPanel(synced, { today: TODAY, hoursUntilNextSync: 20 });
    const open = renderAccountSummaryPanel(synced, { today: TODAY, hoursUntilNextSync: 0 });

    it("offers Sync on the flag once the window is open", () => {
      expect(open).to.match(/<a[^>]*data-testid="account-summary-flag-1"[^>]*href="\/api\/import"|<a href="\/api\/import"[^>]*data-testid="account-summary-flag-1"/);
    });

    it("keeps the flag as a mark, not a Sync link, while it is closed", () => {
      expect(waiting).to.not.match(/<a[^>]*data-testid="account-summary-flag-1"/);
      expect(waiting).to.match(/<span[^>]*class="account-summary-flag is-attention"[^>]*data-testid="account-summary-flag-1"[^>]*aria-label="Chase Checking: not updated in 12 days, SimpleFIN sync in 20h"/);
    });
  });

  it("marks a below-zero balance with a red dot and the word in its tooltip", () => {
    const below = flag(3);
    expect(below).to.include("is-danger");
    expect(below).to.include('title="Below zero"');
    expect(below).to.include("●");
  });

  it("shows nothing on a quiet account or a credit balance owed", () => {
    expect(flag(2)).to.equal(null);
    expect(flag(4)).to.equal(null);
  });

  it("counts a group's flagged accounts next to its label, before the total", () => {
    const cash = groupHtml(html, "cash");
    const count = /<span[^>]*data-testid="account-summary-count-cash"[^>]*>([\s\S]*?)<\/span><\/span>/.exec(cash);
    expect(count, "count").to.not.equal(null);
    expect(count[0]).to.include('title="2 accounts need attention"');
    expect(count[1]).to.match(/>2$/);
    const header = /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(cash)[1];
    expect(header.indexOf("account-summary-label")).to.be.lessThan(header.indexOf("account-summary-count"));
    expect(header.indexOf("account-summary-count")).to.be.lessThan(header.indexOf("account-summary-amount"));
    expect(groupHtml(html, "credit")).to.not.include("account-summary-count");
  });
});
