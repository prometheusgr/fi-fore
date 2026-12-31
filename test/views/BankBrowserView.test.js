/**
 * BankBrowserView tests
 *
 * Tests the panel HTML and, via jsdom, the bank-browser controller it loads.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { JSDOM } = require("jsdom");

let BankBrowserView;
try {
  BankBrowserView = require("../../dist/views/BankBrowserView");
} catch {
  BankBrowserView = require("../../src/views/BankBrowserView");
}

const { generateBankBrowserPanel } = BankBrowserView;

const CONTROLLER_SRC = fs.readFileSync(
  path.join(__dirname, "../../public/bank-browser-controller.js"),
  "utf8",
);

function makeBank(id, name, url) {
  return { id, name, url };
}

function makeEntry(accountId, accountName, accountType, bank, mapping = null) {
  return {
    account: { id: accountId, name: accountName, account_type: accountType, bank_id: bank?.id ?? null },
    bank: bank ?? null,
    mapping,
  };
}

describe("generateBankBrowserPanel HTML", () => {
  it("renders empty state when no entries have a bank", () => {
    const html = generateBankBrowserPanel([
      makeEntry(1, "Checking", "cash", null),
    ]);
    expect(html).to.include("data-testid=\"browser-empty-state\"");
    expect(html).not.to.include("data-testid=\"bank-browser\"");
  });

  it("renders empty state when entries array is empty", () => {
    const html = generateBankBrowserPanel([]);
    expect(html).to.include("data-testid=\"browser-empty-state\"");
  });

  it("renders one tab for two accounts sharing a bank", () => {
    const bank = makeBank(1, "Capital One", "https://capitalone.com");
    const entries = [
      makeEntry(10, "Checking", "cash", bank),
      makeEntry(11, "Credit", "credit", bank),
    ];
    const html = generateBankBrowserPanel(entries);
    const tabMatches = html.match(/data-testid="browser-tab-/g) || [];
    expect(tabMatches).to.have.length(1);
  });

  it("renders two tabs for accounts at different banks", () => {
    const bank1 = makeBank(1, "Chase", "https://chase.com");
    const bank2 = makeBank(2, "Wells Fargo", "https://wellsfargo.com");
    const entries = [
      makeEntry(10, "Chase Checking", "cash", bank1),
      makeEntry(20, "WF Savings", "cash", bank2),
    ];
    const html = generateBankBrowserPanel(entries);
    const tabMatches = html.match(/data-testid="browser-tab-/g) || [];
    expect(tabMatches).to.have.length(2);
  });

  it("puts both accounts in data-accounts JSON for a grouped tab", () => {
    const bank = makeBank(1, "Capital One", "https://capitalone.com");
    const entries = [
      makeEntry(10, "Checking", "cash", bank),
      makeEntry(11, "Credit", "credit", bank),
    ];
    const html = generateBankBrowserPanel(entries);
    const match = html.match(/data-accounts='([^']*)'/);
    expect(match).to.not.be.null;
    const accounts = JSON.parse(match[1]);
    expect(accounts).to.have.length(2);
    expect(accounts[0]).to.deep.equal({ id: 10, name: "Checking" });
    expect(accounts[1]).to.deep.equal({ id: 11, name: "Credit" });
  });

  it("puts single account in data-accounts JSON for a solo tab", () => {
    const bank = makeBank(1, "Chase", "https://chase.com");
    const entries = [makeEntry(10, "Checking", "cash", bank)];
    const html = generateBankBrowserPanel(entries);
    const match = html.match(/data-accounts='([^']*)'/);
    expect(match).to.not.be.null;
    const accounts = JSON.parse(match[1]);
    expect(accounts).to.have.length(1);
    expect(accounts[0]).to.deep.equal({ id: 10, name: "Checking" });
  });

  it("escapes apostrophes in data-accounts so the attribute stays valid JSON", () => {
    const bank = makeBank(5, "Capital One", "https://capitalone.com");
    const html = generateBankBrowserPanel([makeEntry(10, "Bob's Checking", "cash", bank)]);
    const match = html.match(/data-accounts='([^']*)'/);
    expect(match, "data-accounts attribute must be present").to.not.be.null;
    const parsed = JSON.parse(match[1].replace(/&#39;/g, "'"));
    expect(parsed).to.deep.equal([{ id: 10, name: "Bob's Checking" }]);
  });

  it("uses bank name as tab label", () => {
    const bank = makeBank(1, "Capital One", "https://capitalone.com");
    const entries = [makeEntry(10, "Checking", "cash", bank)];
    const html = generateBankBrowserPanel(entries);
    expect(html).to.include("Capital One");
  });

  it("renders webview with the bank url as src", () => {
    const bank = makeBank(1, "Chase", "https://chase.com/login");
    const entries = [makeEntry(10, "Checking", "cash", bank)];
    const html = generateBankBrowserPanel(entries);
    expect(html).to.include('src="https://chase.com/login"');
  });

  it("loads the bank-browser controller instead of an inline script", () => {
    const bank = makeBank(1, "Chase", "https://chase.com");
    const html = generateBankBrowserPanel([makeEntry(10, "Checking", "cash", bank)]);
    expect(html).to.include('<script src="/bank-browser-controller.js"></script>');
    expect(html.match(/<script>/g), "no inline script").to.be.null;
  });

  it("has no inline event handlers", () => {
    const bank = makeBank(1, "Chase", "https://chase.com");
    const html = generateBankBrowserPanel([makeEntry(10, "Checking", "cash", bank)]);
    expect(html).not.to.match(/\son[a-z]+=/);
  });
});

describe("bank-browser-controller", () => {
  // Panel + controller in jsdom, with electronAPI and fetch stubbed before the controller runs
  function buildDom(entries) {
    const stub = `<script>
      window.__bankListeners = {};
      window.__discarded = [];
      window.__fetches = [];
      window.electronAPI = {
        onBankDownload: function(cb) { window.__bankListeners.complete = cb; },
        onBankDownloadFailed: function(cb) { window.__bankListeners.failed = cb; },
        discardBankDownload: function(p) { window.__discarded.push(p); },
        removeBankDownloadListener: function() { window.__bankListeners = {}; }
      };
      window.fetch = function(url, opts) {
        window.__fetches.push({ url: url, body: JSON.parse(opts.body) });
        return new Promise(function() {});
      };
    </script>`;
    const dom = new JSDOM(
      `<!DOCTYPE html><html><body>${stub}
        <div id="panel">${generateBankBrowserPanel(entries)}</div>
        <div id="mapping-result"></div>
        <script>${CONTROLLER_SRC}</script>
      </body></html>`,
      { runScripts: "dangerously", pretendToBeVisual: true },
    );
    return new Promise((resolve) =>
      dom.window.document.addEventListener("DOMContentLoaded", () => resolve(dom.window)),
    );
  }

  const bank = makeBank(1, "Capital One", "https://capitalone.com");
  const otherBank = makeBank(2, "Chase", "https://chase.com");
  const single = [makeEntry(10, "Checking", "cash", bank)];
  const shared = [makeEntry(10, "Checking", "cash", bank), makeEntry(11, "Credit Card", "credit", bank)];

  const notificationOf = (win) => win.document.querySelector('[data-testid="download-notification"]');
  const statusOf = (win) => notificationOf(win).querySelector(".download-status").textContent;
  const selectorsOf = (win) => win.document.querySelectorAll('[data-testid="account-selector"]');

  it("exposes window.BankBrowserController", async () => {
    const win = await buildDom(single);
    expect(win.BankBrowserController).to.be.an("object");
  });

  it("shows the download notification with the filename when a download completes", async () => {
    const win = await buildDom(single);

    win.__bankListeners.complete("/tmp/fi-fore-bank-1-export.csv", "export.csv");

    expect(notificationOf(win).style.display).to.equal("flex");
    expect(win.document.getElementById("download-filename").textContent).to.equal("export.csv");
  });

  it("processes a single-account download straight into that account", async () => {
    const win = await buildDom(single);

    win.__bankListeners.complete("/tmp/export.csv", "export.csv");

    expect(win.__fetches).to.have.length(1);
    expect(win.__fetches[0].url).to.equal("/api/bank-import/process-download");
    expect(win.__fetches[0].body).to.deep.equal({
      filePath: "/tmp/export.csv", filename: "export.csv", accountId: 10, accountName: "Checking",
    });
  });

  it("shows an error banner naming the file when a download fails", async () => {
    const win = await buildDom(single);

    expect(win.__bankListeners.failed, "failure listener registered").to.be.a("function");
    win.__bankListeners.failed("export.ofx", "interrupted");

    expect(notificationOf(win).style.display).to.equal("flex");
    expect(notificationOf(win).classList.contains("download-error")).to.equal(true);
    expect(win.document.getElementById("download-filename").textContent).to.equal("export.ofx");
    expect(statusOf(win)).to.match(/interrupted/i);
  });

  it("clears a previous error state when the next download completes", async () => {
    const win = await buildDom(single);

    win.__bankListeners.failed("export.ofx", "interrupted");
    win.__bankListeners.complete("/tmp/export.csv", "export.csv");

    expect(notificationOf(win).classList.contains("download-error")).to.equal(false);
    expect(statusOf(win)).to.equal("Processing...");
  });

  it("asks which account when the tab's bank has several, then processes the choice", async () => {
    const win = await buildDom(shared);

    win.__bankListeners.complete("/tmp/export.csv", "export.csv");

    const overlay = selectorsOf(win)[0];
    expect(overlay, "selector shown").to.exist;
    expect(overlay.textContent).to.include("Which account is this CSV for?");
    expect(overlay.textContent).to.include("export.csv");
    expect(win.__fetches).to.have.length(0);

    const creditBtn = [...overlay.querySelectorAll(".account-selector-buttons button")]
      .find((b) => b.textContent === "Credit Card");
    creditBtn.click();

    expect(selectorsOf(win)).to.have.length(0);
    expect(win.__fetches[0].body).to.include({ accountId: 11, accountName: "Credit Card" });
  });

  it("renders a filename containing markup as text in the account selector", async () => {
    const win = await buildDom(shared);

    win.__bankListeners.complete("/tmp/x.csv", "<img src=x>.csv");

    const overlay = selectorsOf(win)[0];
    expect(overlay.querySelector("img")).to.be.null;
    expect(overlay.querySelector(".account-selector-filename").textContent).to.equal("<img src=x>.csv");
  });

  it("cancelling the account selector closes it and discards the download", async () => {
    const win = await buildDom(shared);

    win.__bankListeners.complete("/tmp/export.csv", "export.csv");
    win.document.querySelector('[data-testid="account-selector-cancel"]').click();

    expect(selectorsOf(win)).to.have.length(0);
    expect(notificationOf(win).style.display).to.equal("none");
    expect(win.__discarded).to.deep.equal(["/tmp/export.csv"]);
    expect(win.__fetches).to.have.length(0);
  });

  it("each overlapping download's selector closes only itself", async () => {
    const win = await buildDom(shared);

    win.__bankListeners.complete("/tmp/a.csv", "a.csv");
    win.__bankListeners.complete("/tmp/b.csv", "b.csv");
    expect(selectorsOf(win)).to.have.length(2);

    selectorsOf(win)[1].querySelector('[data-testid="account-selector-cancel"]').click();

    expect(selectorsOf(win)).to.have.length(1);
    expect(selectorsOf(win)[0].textContent).to.include("a.csv");
    expect(win.__discarded).to.deep.equal(["/tmp/b.csv"]);
  });

  it("discards the download and says so when the active tab has no account", async () => {
    const win = await buildDom(single);
    win.document.querySelector("webview").setAttribute("data-accounts", "[]");

    win.__bankListeners.complete("/tmp/export.csv", "export.csv");

    expect(win.__discarded).to.deep.equal(["/tmp/export.csv"]);
    expect(notificationOf(win).classList.contains("download-error")).to.equal(true);
    expect(statusOf(win)).to.match(/no account/i);
  });

  it("switches the active tab and webview when a tab is clicked", async () => {
    const win = await buildDom([makeEntry(10, "Checking", "cash", bank), makeEntry(20, "Savings", "cash", otherBank)]);
    const tabs = win.document.querySelectorAll(".browser-tab");

    tabs[1].click();

    const tabId = tabs[1].getAttribute("data-tab-id");
    expect(win.document.querySelectorAll(".browser-tab.active")).to.have.length(1);
    expect(tabs[1].classList.contains("active")).to.equal(true);
    expect(win.document.querySelector(`[data-webview-id="${tabId}"]`).classList.contains("active")).to.equal(true);
    expect(win.BankBrowserController.getActiveWebview().id).to.equal(`webview-${tabId}`);
  });

  it("re-binds to a panel swapped in by HTMX, keeping both download listeners", async () => {
    const win = await buildDom(single);

    win.document.getElementById("panel").innerHTML = generateBankBrowserPanel(shared);
    win.document.dispatchEvent(new win.CustomEvent("htmx:afterSwap", { bubbles: true }));

    expect(win.__bankListeners.complete, "complete listener").to.be.a("function");
    expect(win.__bankListeners.failed, "failure listener").to.be.a("function");

    win.__bankListeners.complete("/tmp/export.csv", "export.csv");
    expect(selectorsOf(win), "uses the new panel's accounts").to.have.length(1);
  });

  it("does not double-bind tab handlers when initialised again on the same panel", async () => {
    const win = await buildDom(single);
    let switches = 0;
    const original = win.BankBrowserController.switchBankTab.bind(win.BankBrowserController);
    win.BankBrowserController.switchBankTab = (id) => { switches++; original(id); };

    win.document.dispatchEvent(new win.CustomEvent("htmx:afterSwap", { bubbles: true }));
    win.BankBrowserController.init();
    win.document.querySelector(".browser-tab").click();

    expect(switches).to.equal(1);
  });

  it("re-running the script on HTMX swap-in binds the existing controller to the new panel", async () => {
    const win = await buildDom(single);
    const controller = win.BankBrowserController;
    win.document.getElementById("panel").innerHTML = generateBankBrowserPanel(shared);

    win.eval(CONTROLLER_SRC);
    win.__bankListeners.complete("/tmp/export.csv", "export.csv");

    expect(win.BankBrowserController).to.equal(controller);
    expect(selectorsOf(win)).to.have.length(1);
  });

  it("binds a panel restored from HTMX history (snapshot of an already-bound panel)", async () => {
    const win = await buildDom([makeEntry(10, "Checking", "cash", bank), makeEntry(20, "Savings", "cash", otherBank)]);
    const panel = win.document.getElementById("panel");
    const snapshot = panel.innerHTML;

    panel.innerHTML = snapshot;
    win.document.dispatchEvent(new win.CustomEvent("htmx:historyRestore", { bubbles: true }));
    const tabs = win.document.querySelectorAll(".browser-tab");
    tabs[1].click();

    expect(tabs[1].classList.contains("active")).to.equal(true);
  });
});

describe("bank browser guidance (#978)", () => {
  const paypal = makeBank(1, "PayPal", "https://paypal.com/login");
  const chase = makeBank(2, "Chase", "https://chase.com");
  const oneEntry = [makeEntry(10, "PayPal Balance", "cash", paypal)];

  it("labels a tab with its bank and account, or the account count when the bank has several", () => {
    expect(generateBankBrowserPanel(oneEntry)).to.include(">PayPal · PayPal Balance</button>");

    const many = generateBankBrowserPanel([
      makeEntry(10, "Checking", "cash", chase),
      makeEntry(11, "Credit", "credit", chase),
    ]);
    expect(many).to.include(">Chase · 2 accounts</button>");
  });

  it("shows the three-step strip with step 1 current", () => {
    const html = generateBankBrowserPanel(oneEntry);
    const steps = [...html.matchAll(/<li[^>]*data-step="(\d)"([^>]*)>([\s\S]*?)<\/li>/g)];
    expect(steps.map((m) => m[1])).to.deep.equal(["1", "2", "3"]);
    expect(steps[0][3]).to.include("Log in");
    expect(steps[1][3]).to.include("Download your statement as CSV");
    expect(steps[2][3]).to.include("Confirm columns");
    expect(steps[0][2]).to.include('aria-current="step"');
    expect(steps[1][2]).to.not.include("aria-current");
    expect(html).to.match(/<ol[^>]*data-testid="browser-steps"/);
  });

  it("opens on the requested bank's tab", () => {
    const entries = [makeEntry(10, "PayPal Balance", "cash", paypal), makeEntry(20, "Chase Checking", "cash", chase)];
    const html = generateBankBrowserPanel(entries, { activeBankId: 2 });
    expect(html).to.match(/class="browser-tab active"\s+data-tab-id="2"/);
    expect(html).to.match(/class="webview-container active"\s+data-webview-id="2"/);
    expect(html).to.not.match(/class="browser-tab active"\s+data-tab-id="1"/);
  });

  it("falls back to the first tab for an unknown bank", () => {
    const html = generateBankBrowserPanel(oneEntry, { activeBankId: 99 });
    expect(html).to.match(/class="browser-tab active"\s+data-tab-id="1"/);
  });

  it("puts the setup status above the empty state, naming the missing step", () => {
    const html = generateBankBrowserPanel([], { setup: { state: "no-account", bankName: "PayPal", bankId: 1 } });
    expect(html).to.include('data-testid="setup-status"');
    expect(html.indexOf("setup-status")).to.be.lessThan(html.indexOf("browser-empty-state"));
  });

  it("hands the empty state's Set up a bank link to the main window from the Import window", () => {
    const link = generateBankBrowserPanel([], { standalone: true }).match(/<a[^>]*data-testid="empty-state-action"[^>]*>/)[0];
    expect(link).to.include('data-action="show-in-main-window"');
    expect(link).to.include('data-path="/api/bank-setup"');
    expect(link).to.not.include("hx-get");

    const inApp = generateBankBrowserPanel([]).match(/<a[^>]*data-testid="empty-state-action"[^>]*>/)[0];
    expect(inApp).to.include("hx-get");
    expect(inApp).to.not.include("show-in-main-window");
  });
});

describe("bank-browser-controller steps (#978)", () => {
  const paypal = makeBank(1, "PayPal", "https://paypal.com/login");
  const chase = makeBank(2, "Chase", "https://chase.com");
  const entries = [
    makeEntry(10, "PayPal Balance", "cash", paypal),
    makeEntry(20, "Chase Checking", "cash", chase),
  ];

  function build(html) {
    const stub = `<script>
      window.__listeners = {};
      window.__fetches = [];
      window.electronAPI = {
        onBankDownload: function(cb) { window.__listeners.complete = cb; },
        removeBankDownloadListener: function() {}
      };
      window.fetch = function(url, opts) {
        window.__fetches.push(JSON.parse(opts.body));
        return new Promise(function() {});
      };
    </script>`;
    const dom = new JSDOM(
      `<!DOCTYPE html><html><body>${stub}<div id="panel">${html}</div><div id="mapping-result"></div>
        <script>${CONTROLLER_SRC}</script></body></html>`,
      { runScripts: "dangerously", pretendToBeVisual: true },
    );
    return new Promise((resolve) =>
      dom.window.document.addEventListener("DOMContentLoaded", () => resolve(dom.window)),
    );
  }

  const currentStep = (win) =>
    win.document.querySelector('[data-testid="browser-steps"] [aria-current="step"]')?.dataset.step;

  function navigateTwice(win, tabId) {
    const webview = win.document.querySelector(`webview[data-tab-id="${tabId}"]`);
    webview.dispatchEvent(new win.Event("dom-ready"));
    const event = new win.Event("did-navigate");
    event.url = "https://bank.test/home";
    webview.dispatchEvent(event);
    return () => webview.dispatchEvent(event);
  }

  it("moves to step 2 once the tab has navigated past its login page, per tab", async () => {
    const win = await build(generateBankBrowserPanel(entries));
    const navigateAgain = navigateTwice(win, "1");
    expect(currentStep(win)).to.equal("1");

    navigateAgain();
    expect(currentStep(win)).to.equal("2");

    win.document.querySelector('.browser-tab[data-tab-id="2"]').click();
    expect(currentStep(win)).to.equal("1");
    win.document.querySelector('.browser-tab[data-tab-id="1"]').click();
    expect(currentStep(win)).to.equal("2");
  });

  it("moves to step 3 when a download arrives", async () => {
    const win = await build(generateBankBrowserPanel(entries));
    win.__listeners.complete("/tmp/x.csv", "x.csv");
    expect(currentStep(win)).to.equal("3");
  });

  it("starts on the tab the panel marked active", async () => {
    const win = await build(generateBankBrowserPanel(entries, { activeBankId: 2 }));
    win.__listeners.complete("/tmp/x.csv", "x.csv");
    expect(win.__fetches[0].accountId).to.equal(20);
  });

  it("sends a one-account bank's download straight through and asks only when there are several", async () => {
    const both = [
      makeEntry(10, "PayPal Balance", "cash", paypal),
      makeEntry(20, "Chase Checking", "cash", chase),
      makeEntry(21, "Chase Credit", "credit", chase),
    ];
    const win = await build(generateBankBrowserPanel(both));
    win.__listeners.complete("/tmp/a.csv", "a.csv");
    expect(win.__fetches).to.have.length(1);
    expect(win.__fetches[0].accountId).to.equal(10);
    expect(win.document.querySelector('[data-testid="account-selector"]')).to.be.null;

    win.document.querySelector('.browser-tab[data-tab-id="2"]').click();
    win.__listeners.complete("/tmp/b.csv", "b.csv");
    expect(win.__fetches).to.have.length(1);
    expect(win.document.querySelector('[data-testid="account-selector"]')).to.exist;
  });
});
