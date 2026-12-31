const { expect } = require("chai");

const { generateImportHubView } = require("../../dist/views/ImportHubView");
const { PURPOSE_LINES } = require("../../dist/models/PurposeLines");

const READY = { state: "ready", bankNames: ["PayPal"] };

const minimalData = {
  accounts: [{ id: 1, name: "Checking", account_type: "cash" }],
};

const wayRow = (html, testId) => html.match(new RegExp(`<li class="import-way[^"]*" data-testid="${testId}">[\\s\\S]*?</li>`))[0];

describe("generateImportHubView: step 1, the file (#2473)", () => {
  describe("the step", () => {
    it("opens on the step bar, File current, and the drop zone with Choose file", () => {
      const html = generateImportHubView(minimalData);
      expect(html).to.include('data-current-step="file"');
      expect(html).to.match(/<li class="import-steps-item is-current" aria-current="step" data-step="file">/);
      expect(html).to.include('data-testid="import-drop"');
      expect(html).to.match(/<label class="btn btn-primary import-file-button" for="csv-file">Choose file<\/label>/);
    });

    it("sends the file on choose, with no Detect Columns button", () => {
      const html = generateImportHubView(minimalData);
      expect(html).to.match(/hx-post="\/api\/bank-import\/detect-mapping"[^>]*hx-trigger="change"/);
      expect(html).to.not.include("detect-btn");
      expect(html).to.not.include("Detect Columns");
    });

    it("has no tab strip, saved mappings list, freshness table or inline handlers", () => {
      const html = generateImportHubView(minimalData);
      expect(html).to.not.include("import-tabs");
      expect(html).to.not.include("saved-mappings");
      expect(html).to.not.include("account-status-table");
      expect(html).to.not.match(/\son(click|change|submit)=/);
    });

    it("lists SimpleFIN and a bank's site as the other ways in, then More ways", () => {
      const html = generateImportHubView(minimalData);
      const simplefin = html.indexOf('data-testid="import-way-simplefin"');
      const download = html.indexOf('data-testid="import-way-download"');
      const more = html.indexOf('data-testid="import-more-ways"');
      expect(simplefin).to.be.greaterThan(-1);
      expect(download).to.be.greaterThan(simplefin);
      expect(more).to.be.greaterThan(download);
      expect(wayRow(html, "import-way-simplefin")).to.match(/href="\/api\/import\?option=sync"[^>]*data-testid="import-option-sync-action"/);
    });

    it("keeps a folder of files and Import your plan under More ways", () => {
      const html = generateImportHubView(minimalData);
      expect(html).to.match(/<details class="import-more-ways"[\s\S]*id="batch-import-form"[\s\S]*data-testid="import-plan-link"/);
      expect(html).to.match(/href="\/api\/forecasts\/import"[^>]*data-testid="import-plan-link"/);
    });

    it("says a folder of files is for the desktop app on a server", () => {
      expect(generateImportHubView({ ...minimalData, serverMode: true })).to.include("A folder of files is available in the desktop app.");
    });

    it("opens a folder of files with no saved columns yet: its files get the Columns step (#2476)", () => {
      const html = generateImportHubView(minimalData);
      expect(html).to.not.include("folder-import-disabled-reason");
      expect(html).to.match(/id="batch-scan-btn"(?![^>]*disabled)/);
    });

    it("sends a scanned folder into the steps, its errors to the folder panel (#2476)", () => {
      const html = generateImportHubView(minimalData);
      expect(html).to.match(/id="batch-import-form"[^>]*hx-target="#batch-import-results"/);
      expect(html).to.match(/id="batch-import-results"[^>]*data-error-slot/);
    });

    it("answers the account step from Home's Import with ?select= (#1292)", () => {
      const html = generateImportHubView({ ...minimalData, selectedAccountId: 1 });
      expect(html).to.include('<input type="hidden" name="accountId" value="1" />');
    });
  });

  describe("a bank's site (#736, #978)", () => {
    const noAccount = { state: "no-account", bankName: "PayPal", bankId: 1 };

    it("offers no dead button in server mode", () => {
      const row = wayRow(generateImportHubView({ ...minimalData, serverMode: true, downloadSetup: READY }), "import-way-download");
      expect(row).to.include('data-testid="import-download-desktop-only"');
      expect(row).to.not.include("Open bank browser");
    });

    it("links to bank setup until a bank has a login URL", () => {
      const row = wayRow(generateImportHubView(minimalData), "import-way-download");
      expect(row).to.include("like PayPal");
      expect(row).to.match(/href="\/api\/bank-setup"[^>]*data-testid="import-download-setup-bank"/);
    });

    it("with a bank URL but no account, names the bank and offers Link an account", () => {
      const row = wayRow(generateImportHubView({ ...minimalData, downloadSetup: noAccount }), "import-way-download");
      expect(row).to.include("PayPal has a login URL but no account.");
      expect(row).to.include("Link an account");
      expect(row).to.not.include("Open bank browser");
    });

    it("once ready, names the banks and opens the bank browser", () => {
      const row = wayRow(generateImportHubView({ ...minimalData, downloadSetup: { state: "ready", bankNames: ["PayPal", "Chase"] } }), "import-way-download");
      expect(row).to.include("Ready: PayPal, Chase");
      expect(row).to.match(/href="\/api\/import\?option=download"[^>]*>Open bank browser</);
    });

    it("escapes the bank name", () => {
      const html = generateImportHubView({
        ...minimalData,
        downloadSetup: { state: "no-account", bankName: "<b>Evil</b>", bankId: 1 },
      });
      expect(html).to.not.include("<b>Evil</b>");
    });

    it("shows the status line until every step is met, and not after", () => {
      const missing = generateImportHubView({ ...minimalData, downloadSetup: noAccount });
      const status = missing.match(/<p[^>]*data-testid="setup-status"[\s\S]*?<\/p>/)[0];
      expect(status).to.include("Bank added ✓");
      expect(status).to.include("Account linked ✗");
      expect(status).to.include("Ready to download");

      expect(generateImportHubView(minimalData)).to.include("Bank added ✗");
      expect(generateImportHubView({ ...minimalData, downloadSetup: READY })).to.not.include(
        'data-testid="setup-status"',
      );
    });

    it("shows the hand-off error alert in the Import window only", () => {
      const standalone = generateImportHubView({ ...minimalData, standalone: true });
      expect(standalone).to.match(/class="alert alert-error"[^>]*hidden[^>]*data-testid="import-handoff-error"/);
      expect(generateImportHubView(minimalData)).to.not.include("import-handoff-error");
    });
  });


  describe("first run (#2473)", () => {
    it("puts one purpose line above step 1 when there are no accounts", () => {
      const html = generateImportHubView({ accounts: [] });
      const line = PURPOSE_LINES.import.replace("'", "&#39;");
      expect(html).to.include(line);
      expect(html.indexOf(line)).to.be.lessThan(html.indexOf('data-testid="import-steps"'));
    });

    it("has no purpose line once an account exists", () => {
      expect(generateImportHubView(minimalData)).to.not.include('data-testid="purpose-line"');
    });
  });

  describe("page shells", () => {
    it("wraps the in-app page with navigation, Import active and no sub-nav (#2253)", () => {
      const html = generateImportHubView(minimalData);
      expect(html).to.include('<h1 class="app-bar-page" data-testid="page-name">Import</h1>');
      expect(html).to.not.include("secondary-nav");
      expect(html).to.match(/data-testid="nav-item-import"[^>]*aria-current="page"/);
      expect(html).to.include("nav-bar");
    });

    it("renders the Import window as the same page under one heading", () => {
      const html = generateImportHubView({ ...minimalData, standalone: true });
      expect(html).to.include("<!DOCTYPE html>");
      expect(html.match(/<h1[ >]/g)).to.have.length(1);
      expect(html).to.include('data-testid="import-step-file"');
      expect(html).to.include('hx-post="/api/bank-import/detect-mapping?standalone=true"');
      expect(html).to.include('data-start-url="/api/import?standalone=true"');
    });
  });
});

describe("isImportWindowUrl (#817)", () => {
  const { isImportWindowUrl } = require("../../dist/views/ImportHubView");

  it("matches the standalone hub URL the window opens at", () => {
    expect(isImportWindowUrl("http://localhost:3000/api/import?standalone=true")).to.equal(true);
  });

  it("matches a standalone hub page with an option", () => {
    expect(isImportWindowUrl("http://localhost:3000/api/import?standalone=true&option=sync")).to.equal(true);
  });

  it("rejects the in-app hub page, which lives in the main window", () => {
    expect(isImportWindowUrl("http://localhost:3000/api/import")).to.equal(false);
    expect(isImportWindowUrl("http://localhost:3000/api/import?option=sync")).to.equal(false);
  });

  it("rejects other app pages and lookalike paths", () => {
    expect(isImportWindowUrl("http://localhost:3000/days")).to.equal(false);
    expect(isImportWindowUrl("http://localhost:3000/api/importer/x")).to.equal(false);
    expect(isImportWindowUrl("http://localhost:3000/api/bank-import")).to.equal(false);
  });

  it("rejects an empty or unparseable URL", () => {
    expect(isImportWindowUrl("")).to.equal(false);
    expect(isImportWindowUrl("not a url")).to.equal(false);
  });
});
