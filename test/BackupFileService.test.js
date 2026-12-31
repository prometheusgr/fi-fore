const fs = require("fs");
const os = require("os");
const path = require("path");
const { expect } = require("chai");
const {
  backupPassphraseFrom,
  restorePassphraseFrom,
  writeBackup,
  MAX_CONCURRENT_CRYPTO_JOBS,
} = require("../dist/services/BackupFileService");

// #1373: passphrase rules and the cap on concurrent scrypt work.

describe("BackupFileService (#1373)", () => {
  describe("backupPassphraseFrom", () => {
    it("treats a missing or blank passphrase as a plain backup", () => {
      expect(backupPassphraseFrom(undefined, undefined)).to.equal(null);
      expect(backupPassphraseFrom("", "")).to.equal(null);
    });

    it("returns the passphrase when the confirm matches", () => {
      expect(backupPassphraseFrom("long enough phrase", "long enough phrase")).to.equal("long enough phrase");
    });

    it("refuses a mismatch, a short passphrase and a non-string", () => {
      expect(() => backupPassphraseFrom("long enough phrase", "long enough phrasE")).to.throw("The passphrases don't match.");
      expect(() => backupPassphraseFrom("short", "short")).to.throw(/at least 8 characters/);
      expect(() => backupPassphraseFrom(["array"], ["array"])).to.throw(/as text/);
      expect(() => backupPassphraseFrom("x".repeat(1025), "x".repeat(1025))).to.throw(/at most 1024/);
    });
  });

  describe("restorePassphraseFrom", () => {
    it("returns null when no passphrase came with the request", () => {
      expect(restorePassphraseFrom(undefined)).to.equal(null);
      expect(restorePassphraseFrom("")).to.equal(null);
      expect(restorePassphraseFrom("any length")).to.equal("any length");
    });
  });

  describe("concurrent encryption", () => {
    it(`refuses a job beyond ${MAX_CONCURRENT_CRYPTO_JOBS} at once instead of queueing more scrypt work`, async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-file-service-"));
      const releases = [];
      const slowDb = { backup: () => new Promise((resolve) => releases.push(resolve)) };
      const options = { passphrase: "long enough phrase", appVersion: "0.0.1", schemaVersion: 1 };
      try {
        const running = Array.from({ length: MAX_CONCURRENT_CRYPTO_JOBS }, (_, i) =>
          writeBackup(slowDb, path.join(dir, `b${i}.enc`), options).catch((err) => err),
        );
        const refused = await writeBackup(slowDb, path.join(dir, "extra.enc"), options).catch((err) => err);

        expect(refused.statusCode).to.equal(409);
        expect(refused.message).to.match(/Another encrypted backup or restore is running/);
        releases.forEach((release) => release());
        await Promise.all(running);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});
