const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { validateBackupFile } = require("../dist/routes/backup");
const {
  encryptFile,
  decryptFile,
  readHeader,
  isEncryptedBackup,
  BackupDecryptError,
  UnsupportedBackupFormatError,
  BACKUP_MAGIC,
  BACKUP_FORMAT_VERSION,
  BACKUP_CHUNK_SIZE,
  DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE,
} = require("../dist/services/BackupCryptoService");

const PASSPHRASE = "correct horse battery staple";
const META = { appVersion: "1.2.3", schemaVersion: 42 };
const OFFSETS = { version: 8, N: 12, chunkSize: 48, metadataLength: 53 };

function workDir() {
  const dir = path.join(__dirname, "data", `backup-crypto-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function headerLength(file) {
  const bytes = fs.readFileSync(file);
  const metadataLength = bytes.readUInt16BE(OFFSETS.metadataLength);
  const keyslotOffset = OFFSETS.metadataLength + 2 + metadataLength;
  return keyslotOffset + 2 + bytes.readUInt16BE(keyslotOffset);
}

function rewrite(file, mutate) {
  const bytes = fs.readFileSync(file);
  mutate(bytes);
  fs.writeFileSync(file, bytes);
}

async function expectRejection(promise, ErrorClass, message) {
  let caught;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught, "expected a rejection").to.be.instanceOf(ErrorClass);
  if (message) expect(caught.message).to.equal(message);
  return caught;
}

function leftovers(dir) {
  return fs.readdirSync(dir).filter((name) => /partial/.test(name));
}

describe("BackupCryptoService", function () {
  this.timeout(60000);
  let dir;
  let sqlitePath;
  let encryptedPath;
  let dbManager;

  before(async function () {
    dir = workDir();
    const livePath = path.join(dir, "live.sqlite");
    dbManager = DatabaseManager.getTestInstance(livePath);
    await dbManager.waitUntilReady();
    sqlitePath = path.join(dir, "plain.sqlite");
    await dbManager.backup(sqlitePath);
    encryptedPath = path.join(dir, "backup.sqlite.enc");
    await encryptFile(sqlitePath, encryptedPath, PASSPHRASE, META);
  });

  after(async function () {
    try { await dbManager.close(); } catch { /* ignore cleanup errors */ }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function copyOfEncrypted(name) {
    const copy = path.join(dir, name);
    fs.copyFileSync(encryptedPath, copy);
    return copy;
  }

  it("round-trips a SQLite file byte for byte", async function () {
    const out = path.join(dir, "roundtrip.sqlite");
    await decryptFile(encryptedPath, out, PASSPHRASE);
    expect(fs.readFileSync(out).equals(fs.readFileSync(sqlitePath))).to.equal(true);
  });

  it("round-trips payloads of zero, exactly one and just over one chunk", async function () {
    for (const size of [0, BACKUP_CHUNK_SIZE, BACKUP_CHUNK_SIZE + 1]) {
      const src = path.join(dir, `payload-${size}.bin`);
      const enc = `${src}.enc`;
      const out = `${src}.out`;
      fs.writeFileSync(src, Buffer.alloc(size, 7));
      await encryptFile(src, enc, PASSPHRASE, META);
      await decryptFile(enc, out, PASSPHRASE);
      expect(fs.readFileSync(out).equals(fs.readFileSync(src)), `size ${size}`).to.equal(true);
    }
  });

  it("writes output that is not a readable SQLite file and starts with the magic", async function () {
    const bytes = fs.readFileSync(encryptedPath);
    expect(bytes.subarray(0, 8).toString("latin1")).to.equal(BACKUP_MAGIC);
    expect(bytes.toString("latin1")).to.not.include("SQLite format 3");
    expect(() => validateBackupFile(encryptedPath)).to.throw();
  });

  it("uses a fresh salt and nonce prefix for every file", async function () {
    const second = path.join(dir, "second.enc");
    await encryptFile(sqlitePath, second, PASSPHRASE, META);
    const a = fs.readFileSync(encryptedPath).subarray(24, 48);
    const b = fs.readFileSync(second).subarray(24, 48);
    expect(a.equals(b)).to.equal(false);
  });

  it("refuses a wrong passphrase with the shared message and leaves no output", async function () {
    const out = path.join(dir, "wrong.sqlite");
    await expectRejection(decryptFile(encryptedPath, out, "not it"), BackupDecryptError, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
    expect(fs.existsSync(out)).to.equal(false);
    expect(leftovers(dir)).to.deep.equal([]);
  });

  it("refuses a tampered header field covered by the AAD", async function () {
    const file = copyOfEncrypted("tampered-header.enc");
    const metadataStart = OFFSETS.metadataLength + 2;
    rewrite(file, (bytes) => {
      const at = bytes.indexOf("42", metadataStart, "latin1");
      bytes[at] = "9".charCodeAt(0);
    });
    await expectRejection(decryptFile(file, path.join(dir, "th.sqlite"), PASSPHRASE), BackupDecryptError, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
  });

  it("refuses tampered ciphertext with the same message as a wrong passphrase", async function () {
    const file = copyOfEncrypted("tampered-body.enc");
    rewrite(file, (bytes) => { bytes[headerLength(file) + 10] ^= 0x01; });
    const out = path.join(dir, "tb.sqlite");
    await expectRejection(decryptFile(file, out, PASSPHRASE), BackupDecryptError, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
    expect(fs.existsSync(out)).to.equal(false);
    expect(leftovers(dir)).to.deep.equal([]);
  });

  it("refuses a file truncated mid-chunk or at a chunk boundary", async function () {
    const src = path.join(dir, "two-chunks.bin");
    fs.writeFileSync(src, Buffer.alloc(BACKUP_CHUNK_SIZE + 100, 3));
    const enc = `${src}.enc`;
    await encryptFile(src, enc, PASSPHRASE, META);
    const full = fs.readFileSync(enc);
    const atBoundary = headerLength(enc) + BACKUP_CHUNK_SIZE + 16;
    for (const length of [full.length - 1, atBoundary, headerLength(enc)]) {
      const cut = path.join(dir, `cut-${length}.enc`);
      fs.writeFileSync(cut, full.subarray(0, length));
      await expectRejection(decryptFile(cut, `${cut}.out`, PASSPHRASE), BackupDecryptError, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
    }
  });

  it("refuses bytes appended after the final chunk", async function () {
    const file = copyOfEncrypted("appended.enc");
    fs.appendFileSync(file, Buffer.alloc(40, 1));
    await expectRejection(decryptFile(file, path.join(dir, "appended.sqlite"), PASSPHRASE), BackupDecryptError, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
  });

  it("refuses a file cut inside its header", async function () {
    const cut = path.join(dir, "cut-header.enc");
    fs.writeFileSync(cut, fs.readFileSync(encryptedPath).subarray(0, 20));
    await expectRejection(readHeader(cut), BackupDecryptError, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
  });

  it("refuses an empty passphrase on encrypt and decrypt", async function () {
    await expectRejection(encryptFile(sqlitePath, path.join(dir, "empty.enc"), "", META), Error);
    await expectRejection(decryptFile(encryptedPath, path.join(dir, "empty.sqlite"), ""), Error);
    expect(fs.existsSync(path.join(dir, "empty.enc"))).to.equal(false);
  });

  it("refuses an unknown format version with a clear message", async function () {
    const file = copyOfEncrypted("future.enc");
    rewrite(file, (bytes) => bytes.writeUInt16BE(BACKUP_FORMAT_VERSION + 1, OFFSETS.version));
    const err = await expectRejection(readHeader(file), UnsupportedBackupFormatError);
    expect(err.message).to.match(/newer version of fi-fore/);
    await expectRejection(decryptFile(file, path.join(dir, "future.sqlite"), PASSPHRASE), UnsupportedBackupFormatError);
  });

  it("rejects scrypt parameters above the clamp before deriving a key", async function () {
    const file = copyOfEncrypted("huge-n.enc");
    rewrite(file, (bytes) => bytes.writeUInt32BE(2 ** 30, OFFSETS.N));
    const started = Date.now();
    await expectRejection(decryptFile(file, path.join(dir, "huge.sqlite"), PASSPHRASE), BackupDecryptError, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
    expect(Date.now() - started).to.be.below(200);
  });

  it("rejects a chunk size outside the allowed range", async function () {
    const file = copyOfEncrypted("huge-chunk.enc");
    rewrite(file, (bytes) => bytes.writeUInt32BE(0xffffffff, OFFSETS.chunkSize));
    await expectRejection(readHeader(file), BackupDecryptError, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
  });

  it("reads the schema and app version from the header without a passphrase", async function () {
    const header = await readHeader(encryptedPath);
    expect(header.formatVersion).to.equal(BACKUP_FORMAT_VERSION);
    expect(header.metadata.appVersion).to.equal("1.2.3");
    expect(header.metadata.schemaVersion).to.equal(42);
    expect(new Date(header.metadata.createdAt).toString()).to.not.equal("Invalid Date");
  });

  it("detects a plain SQLite backup as unencrypted and leaves it untouched", async function () {
    const before = fs.readFileSync(sqlitePath);
    expect(await isEncryptedBackup(sqlitePath)).to.equal(false);
    expect(await readHeader(sqlitePath)).to.equal(null);
    expect(() => validateBackupFile(sqlitePath)).to.not.throw();
    expect(fs.readFileSync(sqlitePath).equals(before)).to.equal(true);
  });

  it("detects encryption by header, not by file extension", async function () {
    const disguised = copyOfEncrypted("disguised.sqlite");
    expect(await isEncryptedBackup(disguised)).to.equal(true);
    expect(await isEncryptedBackup(encryptedPath)).to.equal(true);
  });

  it("keeps the schema guard working after decryption", async function () {
    const newer = path.join(dir, "newer.enc");
    await encryptFile(sqlitePath, newer, PASSPHRASE, { appVersion: "9.9.9", schemaVersion: DatabaseManager.getLatestMigrationVersion() + 1 });
    const header = await readHeader(newer);
    expect(header.metadata.schemaVersion).to.be.above(DatabaseManager.getLatestMigrationVersion());
    const out = path.join(dir, "guarded.sqlite");
    await decryptFile(encryptedPath, out, PASSPHRASE);
    expect(validateBackupFile(out)).to.equal(DatabaseManager.getLatestMigrationVersion());
  });

  it("replaces an existing destination only after success", async function () {
    const dest = path.join(dir, "existing.sqlite");
    fs.writeFileSync(dest, "keep me");
    await expectRejection(decryptFile(encryptedPath, dest, "nope"), BackupDecryptError);
    expect(fs.readFileSync(dest, "utf8")).to.equal("keep me");
    await decryptFile(encryptedPath, dest, PASSPHRASE);
    expect(fs.readFileSync(dest).equals(fs.readFileSync(sqlitePath))).to.equal(true);
    expect(leftovers(dir)).to.deep.equal([]);
  });

  it("never logs the passphrase", async function () {
    const secret = "log-canary-passphrase";
    const seen = [];
    const original = {};
    for (const level of ["log", "info", "warn", "error", "debug"]) {
      original[level] = console[level];
      console[level] = (...args) => seen.push(args.map(String).join(" "));
    }
    try {
      const enc = path.join(dir, "canary.enc");
      await encryptFile(sqlitePath, enc, secret, META);
      await decryptFile(enc, path.join(dir, "canary.sqlite"), secret);
      await decryptFile(enc, path.join(dir, "canary2.sqlite"), `${secret}x`).catch((err) => seen.push(String(err), err.stack));
    } finally {
      Object.assign(console, original);
    }
    expect(seen.join("\n")).to.not.include(secret);
  });
});
