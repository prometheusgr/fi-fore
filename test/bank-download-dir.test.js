const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");
const bankPaths = require("../dist/utils/bankDownloadPath");
const { sweepBankDownloads } = require("../dist/electron/bankDownloads");

describe("Bank download folder per profile (#1927)", () => {
  const temp = path.join(os.tmpdir(), "fi-fore-1927-temp");
  const installed = path.join(os.homedir(), ".fi-fore");
  const testLaunch = path.join(temp, "scratch", "fi-fore-user-data");

  afterEach(() => bankPaths.setBankDownloadDir(null));

  it("gives each profile its own subfolder of temp", () => {
    const a = bankPaths.bankDownloadDirFor(temp, installed);
    const b = bankPaths.bankDownloadDirFor(temp, testLaunch);

    expect(a).to.not.equal(b);
    expect(path.dirname(a)).to.equal(temp);
    expect(path.dirname(b)).to.equal(temp);
    expect(bankPaths.bankDownloadDirFor(temp, installed)).to.equal(a);
  });

  it("treats a differently-cased spelling of one profile on Windows as the same folder", function () {
    if (process.platform !== "win32") this.skip();
    expect(bankPaths.bankDownloadDirFor(temp, installed.toUpperCase())).to.equal(
      bankPaths.bankDownloadDirFor(temp, installed),
    );
  });

  it("sweeping one profile's folder leaves another profile's pending download in place", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "bank-dl-1927-"));
    try {
      const mine = bankPaths.bankDownloadDirFor(root, testLaunch);
      const theirs = bankPaths.bankDownloadDirFor(root, installed);
      fs.mkdirSync(mine, { recursive: true });
      fs.mkdirSync(theirs, { recursive: true });
      const pending = path.join(theirs, "fi-fore-bank-x-export.csv");
      const loose = path.join(root, "fi-fore-bank-y-export.csv");
      const stale = path.join(mine, "fi-fore-bank-z-export.csv");
      for (const f of [pending, loose, stale]) fs.writeFileSync(f, "a,b\n");

      sweepBankDownloads(mine);

      expect(fs.existsSync(stale)).to.equal(false);
      expect(fs.existsSync(pending)).to.equal(true);
      expect(fs.existsSync(loose)).to.equal(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("accepts a download only from the folder this launch registered", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "bank-dl-1927-reg-"));
    try {
      const dir = bankPaths.bankDownloadDirFor(root, testLaunch);
      const siblingDir = bankPaths.bankDownloadDirFor(root, installed);
      fs.mkdirSync(dir);
      fs.mkdirSync(siblingDir);
      const name = "fi-fore-bank-x-export.csv";
      const [file, sibling, loose] = [dir, siblingDir, root].map((d) => path.join(d, name));
      for (const f of [file, sibling, loose]) fs.writeFileSync(f, "a,b");

      expect(bankPaths.isRegisteredBankDownload(file)).to.equal(false);
      bankPaths.setBankDownloadDir(dir);

      expect(bankPaths.isRegisteredBankDownload(file)).to.equal(true);
      expect(bankPaths.isRegisteredBankDownload(sibling)).to.equal(false);
      expect(bankPaths.isRegisteredBankDownload(loose)).to.equal(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  describe("ownership and symlink checks (#2072)", () => {
    let root;
    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "bank-dl-2072-"));
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    const linkDir = (target, link) => fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");

    it("creates a missing folder", () => {
      const dir = path.join(root, "fi-fore-downloads-a");
      bankPaths.prepareBankDownloadDir(dir);
      expect(fs.lstatSync(dir).isDirectory()).to.equal(true);
    });

    it("refuses a folder pre-created as a link elsewhere", () => {
      const elsewhere = path.join(root, "attacker");
      const dir = path.join(root, "fi-fore-downloads-a");
      fs.mkdirSync(elsewhere);
      linkDir(elsewhere, dir);
      expect(() => bankPaths.prepareBankDownloadDir(dir)).to.throw(/not a real directory/);
    });

    it("refuses a folder owned by another user", function () {
      if (process.platform === "win32") this.skip();
      const dir = path.join(root, "fi-fore-downloads-a");
      fs.mkdirSync(dir);
      expect(() => bankPaths.prepareBankDownloadDir(dir, process.getuid() + 1)).to.throw(/another user/);
    });

    it("repairs loose permissions on an owned folder", function () {
      if (process.platform === "win32") this.skip();
      const dir = path.join(root, "fi-fore-downloads-a");
      fs.mkdirSync(dir, { mode: 0o755 });
      fs.chmodSync(dir, 0o755);
      bankPaths.prepareBankDownloadDir(dir);
      expect(fs.lstatSync(dir).mode & 0o777).to.equal(0o700);
    });

    it("accepts a real file inside the registered folder", () => {
      const dir = path.join(root, "fi-fore-downloads-a");
      bankPaths.prepareBankDownloadDir(dir);
      bankPaths.setBankDownloadDir(dir);
      const file = path.join(dir, "fi-fore-bank-x-export.csv");
      fs.writeFileSync(file, "a,b\n");
      expect(bankPaths.isRegisteredBankDownload(file)).to.equal(true);
    });

    it("rejects a download that is a symlink to a file elsewhere", function () {
      const dir = path.join(root, "fi-fore-downloads-a");
      bankPaths.prepareBankDownloadDir(dir);
      bankPaths.setBankDownloadDir(dir);
      const secret = path.join(root, "secret.csv");
      fs.writeFileSync(secret, "a,b\n");
      const link = path.join(dir, "fi-fore-bank-x-export.csv");
      try {
        fs.symlinkSync(secret, link, "file");
      } catch (err) {
        if (err.code === "EPERM") this.skip();
        throw err;
      }
      expect(bankPaths.isRegisteredBankDownload(link)).to.equal(false);
    });

    it("rejects a download whose registered folder was swapped for a link", () => {
      const dir = path.join(root, "fi-fore-downloads-a");
      const elsewhere = path.join(root, "attacker");
      fs.mkdirSync(elsewhere);
      fs.writeFileSync(path.join(elsewhere, "fi-fore-bank-x-export.csv"), "a,b\n");
      linkDir(elsewhere, dir);
      bankPaths.setBankDownloadDir(dir);
      expect(bankPaths.isRegisteredBankDownload(path.join(dir, "fi-fore-bank-x-export.csv"))).to.equal(false);
    });
  });
});
