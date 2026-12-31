const { expect } = require("chai");
const nodeCrypto = require("crypto");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { HouseholdSecretRepository } = require("../dist/repositories/HouseholdSecretRepository");
const {
  SecretStore,
  SafeStorageSecretCipher,
  AesGcmSecretCipher,
  SecretStorageUnavailableError,
  SecretUnreadableError,
} = require("../dist/services/SecretStore");

const ACCESS_URL = "https://user123:pass456@bridge.simplefin.org/simplefin";
const KEY = nodeCrypto.randomBytes(32).toString("hex");

/** What safeStorage writes on "machine" A under key k1; Electron 44's sync encryptString used the same key store. */
function sealed(plain, { machine = "A", key = "k1" } = {}) {
  return Buffer.from(`${machine}:${key}:${plain}`, "utf8");
}

function removedInElectron46() {
  throw new Error("The synchronous safeStorage API was removed in Electron 46.");
}

/** Mimics Electron 45+ async safeStorage: reversible, bound to this "machine", aware of retired keys. */
function fakeSafeStorage({
  available = true,
  backend = "gnome_libsecret",
  machine = "A",
  key = "k1",
  retiredKeys = [],
  encryptFails = false,
  whileEncrypting = async () => {},
} = {}) {
  return {
    isAsyncEncryptionAvailable: async () => available,
    getSelectedStorageBackend: () => backend,
    encryptStringAsync: async (plain) => {
      if (encryptFails) throw new Error("Error while encrypting the text provided to safeStorage.encryptStringAsync.");
      await whileEncrypting();
      return sealed(plain, { machine, key });
    },
    decryptStringAsync: async (buf) => {
      const [m, k, ...rest] = buf.toString("utf8").split(":");
      if (m !== machine || (k !== key && !retiredKeys.includes(k))) {
        throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.");
      }
      return { result: rest.join(":"), shouldReEncrypt: k !== key };
    },
    isEncryptionAvailable: removedInElectron46,
    encryptString: removedInElectron46,
    decryptString: removedInElectron46,
  };
}

async function rejectionOf(promise) {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error("expected the promise to reject");
}

describe("createSecretCipher", () => {
  const { createSecretCipher } = require("../dist/services/SecretStore");

  it("uses safeStorage on desktop", () => {
    expect(createSecretCipher({ serverMode: false, secretsKey: KEY, safeStorage: fakeSafeStorage() })).to.be.instanceOf(
      SafeStorageSecretCipher,
    );
  });

  it("uses AES-256-GCM keyed by FIFORE_SECRETS_KEY in server mode", async () => {
    const cipher = createSecretCipher({ serverMode: true, secretsKey: KEY, safeStorage: fakeSafeStorage() });
    expect(cipher).to.be.instanceOf(AesGcmSecretCipher);
    await cipher.assertWritable();
  });
});

describe("SecretStore", () => {
  let dbManager;
  let repo;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("secret-store"));
    await dbManager.waitUntilReady();
    repo = new HouseholdSecretRepository(dbManager);
  });

  after(async () => {
    await dbManager.close();
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM household_secrets");
  });

  async function storedCiphertext(name) {
    const row = await dbManager.getAsync("SELECT ciphertext FROM household_secrets WHERE name = ?", [name]);
    return row && Buffer.from(row.ciphertext);
  }

  describe("with Electron safeStorage (desktop)", () => {
    it("round-trips a secret without storing it in plain text", async () => {
      const store = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage()));
      await store.set("simplefin", ACCESS_URL);

      expect(await store.get("simplefin")).to.equal(ACCESS_URL);
      expect(await storedCiphertext("simplefin")).to.exist;
    });

    it("replaces a secret set twice, and deletes it", async () => {
      const store = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage()));
      await store.set("simplefin", "https://a:b@old.example/sf");
      await store.set("simplefin", ACCESS_URL);
      expect(await store.get("simplefin")).to.equal(ACCESS_URL);

      await store.delete("simplefin");
      expect(await store.get("simplefin")).to.equal(null);
    });

    it("refuses to store a secret when safeStorage is unavailable", async () => {
      const store = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage({ available: false })));
      const err = await rejectionOf(store.set("simplefin", ACCESS_URL));
      expect(err).to.be.instanceOf(SecretStorageUnavailableError);
      expect(err.message).to.equal(
        "Can't save the SimpleFIN token: this computer's secure storage isn't available.",
      );
      expect(await storedCiphertext("simplefin")).to.equal(null);
    });

    it("refuses before writing when safeStorage is unavailable, so a one-shot token isn't spent", async () => {
      const store = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage({ available: false })));
      expect(await rejectionOf(store.assertWritable())).to.be.instanceOf(SecretStorageUnavailableError);
    });

    it("refuses when safeStorage isn't loaded at all (not running in Electron)", async () => {
      const store = new SecretStore(repo, new SafeStorageSecretCipher(undefined));
      expect(await rejectionOf(store.assertWritable())).to.be.instanceOf(SecretStorageUnavailableError);
    });

    it("refuses to store a secret when the backend is basic_text (Linux without a keyring)", async () => {
      const store = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage({ backend: "basic_text" })));
      const err = await rejectionOf(store.set("simplefin", ACCESS_URL));
      expect(err).to.be.instanceOf(SecretStorageUnavailableError);
      expect(err.message).to.equal(
        "Can't save the SimpleFIN token: no system keyring was found, so it would be stored unprotected. Set up a keyring (such as GNOME Keyring or KWallet), then try again.",
      );
    });

    it("reports a secret another computer encrypted as unreadable", async () => {
      await new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage({ machine: "A" }))).set("simplefin", ACCESS_URL);
      const elsewhere = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage({ machine: "B" })));

      let err;
      try {
        await elsewhere.get("simplefin");
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(SecretUnreadableError);
      expect(err.message).to.equal("Reconnect: this computer can't read the saved SimpleFIN token.");
      expect(err.message).not.to.contain("pass456");
    });

    it("reads a secret saved by Electron 44's sync safeStorage, and leaves it as it was (#1878)", async () => {
      const legacy = sealed(ACCESS_URL);
      await repo.set("simplefin", legacy);
      const store = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage()));

      expect(await store.get("simplefin")).to.equal(ACCESS_URL);
      expect((await storedCiphertext("simplefin")).equals(legacy)).to.equal(true);
    });

    it("re-encrypts a secret under the current key when safeStorage asks to", async () => {
      await repo.set("simplefin", sealed(ACCESS_URL, { key: "k0" }));
      const safeStorage = fakeSafeStorage({ key: "k1", retiredKeys: ["k0"] });
      const store = new SecretStore(repo, new SafeStorageSecretCipher(safeStorage));

      expect(await store.get("simplefin")).to.equal(ACCESS_URL);
      expect((await storedCiphertext("simplefin")).equals(sealed(ACCESS_URL, { key: "k1" }))).to.equal(true);
      const afterRetirement = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage({ key: "k1" })));
      expect(await afterRetirement.get("simplefin")).to.equal(ACCESS_URL);
    });

    it("keeps the old ciphertext when re-encrypting fails, so the secret isn't lost", async () => {
      const legacy = sealed(ACCESS_URL, { key: "k0" });
      await repo.set("simplefin", legacy);
      const store = new SecretStore(
        repo,
        new SafeStorageSecretCipher(fakeSafeStorage({ key: "k1", retiredKeys: ["k0"], encryptFails: true })),
      );

      expect(await store.get("simplefin")).to.equal(ACCESS_URL);
      expect((await storedCiphertext("simplefin")).equals(legacy)).to.equal(true);
    });

    it("doesn't overwrite a token saved while it was re-encrypting the old one", async () => {
      await repo.set("simplefin", sealed(ACCESS_URL, { key: "k0" }));
      const newer = sealed("https://new:token@bridge.simplefin.org/simplefin", { key: "k1" });
      let raced = false;
      const safeStorage = fakeSafeStorage({
        key: "k1",
        retiredKeys: ["k0"],
        whileEncrypting: async () => {
          if (raced) return;
          raced = true;
          await repo.set("simplefin", newer);
        },
      });
      const store = new SecretStore(repo, new SafeStorageSecretCipher(safeStorage));

      expect(await store.get("simplefin")).to.equal(ACCESS_URL);
      expect((await storedCiphertext("simplefin")).equals(newer)).to.equal(true);
    });

    it("doesn't bring back a token deleted while it was re-encrypting", async () => {
      await repo.set("simplefin", sealed(ACCESS_URL, { key: "k0" }));
      const safeStorage = fakeSafeStorage({
        key: "k1",
        retiredKeys: ["k0"],
        whileEncrypting: () => repo.delete("simplefin"),
      });
      const store = new SecretStore(repo, new SafeStorageSecretCipher(safeStorage));

      await store.get("simplefin");
      expect(await storedCiphertext("simplefin")).to.equal(null);
    });

    it("won't re-encrypt into basic_text, and keeps the old ciphertext", async () => {
      const legacy = sealed(ACCESS_URL, { key: "k0" });
      await repo.set("simplefin", legacy);
      const store = new SecretStore(
        repo,
        new SafeStorageSecretCipher(fakeSafeStorage({ key: "k1", retiredKeys: ["k0"], backend: "basic_text" })),
      );

      expect(await store.get("simplefin")).to.equal(ACCESS_URL);
      expect((await storedCiphertext("simplefin")).equals(legacy)).to.equal(true);
    });

    it("reports a saved secret as unreadable, never as plain text, when safeStorage is unavailable", async () => {
      const legacy = sealed(ACCESS_URL);
      await repo.set("simplefin", legacy);
      const store = new SecretStore(repo, new SafeStorageSecretCipher(fakeSafeStorage({ available: false })));

      const err = await rejectionOf(store.get("simplefin"));
      expect(err).to.be.instanceOf(SecretUnreadableError);
      expect((await storedCiphertext("simplefin")).equals(legacy)).to.equal(true);
    });
  });

  describe("with AES-256-GCM (server mode)", () => {
    it("round-trips a secret, and the ciphertext doesn't contain it", async () => {
      const store = new SecretStore(repo, new AesGcmSecretCipher(KEY));
      await store.set("simplefin", ACCESS_URL);

      expect(await store.get("simplefin")).to.equal(ACCESS_URL);
      const stored = await storedCiphertext("simplefin");
      expect(stored.toString("latin1")).not.to.contain("pass456");
    });

    it("refuses to store a secret without FIFORE_SECRETS_KEY", async () => {
      const store = new SecretStore(repo, new AesGcmSecretCipher(undefined));
      let err;
      try {
        await store.set("simplefin", ACCESS_URL);
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(SecretStorageUnavailableError);
      expect(err.message).to.equal(
        "Can't save the SimpleFIN token: the server has no FIFORE_SECRETS_KEY. Set it to 64 hex characters (32 random bytes).",
      );
      expect(await storedCiphertext("simplefin")).to.equal(null);
    });

    it("refuses a FIFORE_SECRETS_KEY that isn't 32 bytes of hex", async () => {
      const store = new SecretStore(repo, new AesGcmSecretCipher("too-short"));
      const err = await rejectionOf(store.assertWritable());
      expect(err).to.be.instanceOf(SecretStorageUnavailableError);
      expect(err.message).to.match(/64 hex characters/);
    });

    it("reports a secret encrypted under another key as unreadable", async () => {
      await new SecretStore(repo, new AesGcmSecretCipher(KEY)).set("simplefin", ACCESS_URL);
      const rotated = new SecretStore(repo, new AesGcmSecretCipher(nodeCrypto.randomBytes(32).toString("hex")));

      let err;
      try {
        await rotated.get("simplefin");
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(SecretUnreadableError);
      expect(err.message).to.equal("Reconnect: this computer can't read the saved SimpleFIN token.");
    });

    it("binds a ciphertext to its name, so it can't be replayed under another", async () => {
      const store = new SecretStore(repo, new AesGcmSecretCipher(KEY));
      await store.set("simplefin", ACCESS_URL);
      await dbManager.runAsync(
        "INSERT INTO household_secrets (name, ciphertext) SELECT 'other', ciphertext FROM household_secrets WHERE name = 'simplefin'",
      );

      let err;
      try {
        await store.get("other");
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(SecretUnreadableError);
    });
  });
});
