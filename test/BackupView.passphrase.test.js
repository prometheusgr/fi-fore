const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { generateBackupView } = require("../dist/views/BackupView");

// #1373: Backup & Restore offers an optional passphrase, warns it can't be recovered, and asks for it on restore.

function render(isServerMode) {
  const html = generateBackupView({
    appVersion: "0.1.0",
    schemaVersion: 81,
    dbSizeMB: 1,
    dbPath: "C:/data/transactions.sqlite",
    suggestedFilename: "fi-fore-backup-v0.1.0-schema81-2026-11-27.sqlite",
    isServerMode,
    exportYears: [2026],
    exportYear: 2026,
  });
  return { html, document: new JSDOM(html).window.document };
}

const labelFor = (document, input) => document.querySelector(`label[for="${input.id}"]`);

for (const isServerMode of [false, true]) {
  describe(`Backup view passphrase (#1373), ${isServerMode ? "server" : "desktop"}`, () => {
    it("offers an optional passphrase and a confirm field, both password inputs with labels", () => {
      const { document } = render(isServerMode);
      const passphrase = document.querySelector('[data-testid="backup-passphrase"]');
      const confirm = document.querySelector('[data-testid="backup-passphrase-confirm"]');

      for (const input of [passphrase, confirm]) {
        expect(input.getAttribute("type")).to.equal("password");
        expect(input.getAttribute("autocomplete")).to.equal("new-password");
        expect(input.hasAttribute("required")).to.equal(false);
        expect(input.hasAttribute("value")).to.equal(false);
      }
      expect(labelFor(document, passphrase).textContent).to.match(/Passphrase/);
      expect(labelFor(document, confirm).textContent).to.match(/Confirm passphrase/);
    });

    it("says blank means a plain backup and that a forgotten passphrase can't be recovered", () => {
      const { document } = render(isServerMode);
      const form = document.querySelector('[data-testid="backup-form"]');

      expect(form.textContent).to.match(/Leave it blank/);
      const warning = document.querySelector('[data-testid="backup-passphrase-warning"]');
      expect(warning.textContent).to.include("If you forget the passphrase");
      expect(warning.textContent).to.include("can't reset it or recover it");
      expect(document.querySelector('[data-testid="backup-passphrase"]').getAttribute("aria-describedby")).to.include(warning.id);
    });

    it("keeps the restore passphrase field hidden until a backup turns out to be encrypted", () => {
      const { document } = render(isServerMode);
      const section = document.querySelector('[data-testid="restore-passphrase-section"]');
      const input = document.querySelector('[data-testid="restore-passphrase"]');

      expect(section.hasAttribute("hidden")).to.equal(true);
      expect(input.getAttribute("type")).to.equal("password");
      expect(input.getAttribute("autocomplete")).to.equal("current-password");
      expect(labelFor(document, input).textContent).to.match(/Backup passphrase/);
    });

    it("announces status and errors through a live region", () => {
      const { document } = render(isServerMode);
      const status = document.querySelector('[data-testid="backup-status"]');

      expect(status.getAttribute("aria-live")).to.equal("polite");
    });

    it("wires behaviour through the controller: no inline script or handlers", () => {
      const { html, document } = render(isServerMode);

      expect(document.querySelector('script[src="/backup-controller.js"]')).to.not.equal(null);
      expect([...document.querySelectorAll("script")].every((s) => s.getAttribute("src"))).to.equal(true);
      expect(html).to.not.match(/\son(click|change|submit|input)=/i);
      expect(document.querySelector('[data-controller="backup"]').dataset.serverMode).to.equal(String(isServerMode));
    });
  });
}

describe("Backup view passphrase (#1373), server mode only", () => {
  it("accepts encrypted files in the restore upload", () => {
    const { document } = render(true);
    expect(document.querySelector("#backup-file").getAttribute("accept")).to.include(".enc");
  });

  it("says plainly that the server handles the passphrase while it encrypts", () => {
    const { document } = render(true);
    expect(document.querySelector('[data-testid="backup-form"]').textContent).to.include("never stores or logs it");
  });

  it("downloads through a POST form, never a link that could carry the passphrase in its URL", () => {
    const { document } = render(true);
    expect(document.querySelector('a[href*="/api/backup/download"]')).to.equal(null);
    expect(document.querySelector('[data-testid="backup-form"]').getAttribute("method")).to.equal("post");
  });
});
