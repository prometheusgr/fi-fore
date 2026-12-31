import crypto from "crypto";
import { AppError } from "../errors/AppError";
import { SIMPLEFIN_UNREADABLE_ERROR } from "../models/SimpleFinProblem";
import { HouseholdSecretRepository } from "../repositories/HouseholdSecretRepository";

export const SECRETS_KEY_ENV_VAR = "FIFORE_SECRETS_KEY";

export class SecretStorageUnavailableError extends AppError {
  constructor(message: string) {
    super(503, message, "SECRET_STORAGE_UNAVAILABLE");
  }
}

/** Raised for a secret saved elsewhere, e.g. a backup restored on another computer. */
export class SecretUnreadableError extends AppError {
  constructor() {
    super(409, SIMPLEFIN_UNREADABLE_ERROR, "SECRET_UNREADABLE");
  }
}

export interface DecryptedSecret {
  plaintext: string;
  /** The key store rotated since this was written; saving it again moves it to the current key. */
  shouldReEncrypt: boolean;
}

export interface SecretCipher {
  /** Rejects with SecretStorageUnavailableError when a secret can't be stored safely. */
  assertWritable(): Promise<void>;
  encrypt(name: string, plaintext: string): Promise<Buffer>;
  /** Rejects with SecretUnreadableError when this ciphertext can't be decrypted here. */
  decrypt(name: string, ciphertext: Buffer): Promise<DecryptedSecret>;
}

/** The subset of Electron's async safeStorage this store uses; Electron 46 drops the sync API. */
export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  getSelectedStorageBackend?(): string;
  encryptStringAsync(plaintext: string): Promise<Buffer>;
  decryptStringAsync(ciphertext: Buffer): Promise<{ shouldReEncrypt: boolean; result: string }>;
}

/** Desktop: the OS keychain (DPAPI, Keychain, libsecret) via Electron safeStorage. */
export class SafeStorageSecretCipher implements SecretCipher {
  constructor(private safeStorage: SafeStorageLike | undefined) {}

  async assertWritable(): Promise<void> {
    await this.writableSafeStorage();
  }

  async encrypt(_name: string, plaintext: string): Promise<Buffer> {
    return (await this.writableSafeStorage()).encryptStringAsync(plaintext);
  }

  async decrypt(_name: string, ciphertext: Buffer): Promise<DecryptedSecret> {
    if (!this.safeStorage || !(await this.safeStorage.isAsyncEncryptionAvailable())) {
      throw new SecretUnreadableError();
    }
    try {
      const { result, shouldReEncrypt } = await this.safeStorage.decryptStringAsync(ciphertext);
      return { plaintext: result, shouldReEncrypt };
    } catch {
      throw new SecretUnreadableError();
    }
  }

  private async writableSafeStorage(): Promise<SafeStorageLike> {
    const safeStorage = this.safeStorage;
    if (!safeStorage || !(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new SecretStorageUnavailableError(
        "Can't save the SimpleFIN token: this computer's secure storage isn't available.",
      );
    }
    // basic_text "encrypts" with a hardcoded password, so it protects nothing.
    if (safeStorage.getSelectedStorageBackend?.() === "basic_text") {
      throw new SecretStorageUnavailableError(
        "Can't save the SimpleFIN token: no system keyring was found, so it would be stored unprotected. Set up a keyring (such as GNOME Keyring or KWallet), then try again.",
      );
    }
    return safeStorage;
  }
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Server mode: AES-256-GCM, stored as iv | tag | ciphertext, with the secret's name as AAD. */
export class AesGcmSecretCipher implements SecretCipher {
  private key: Buffer | null;

  constructor(hexKey: string | undefined) {
    this.key = hexKey && /^[0-9a-fA-F]{64}$/.test(hexKey) ? Buffer.from(hexKey, "hex") : null;
  }

  async assertWritable(): Promise<void> {
    this.writableKey();
  }

  async encrypt(name: string, plaintext: string): Promise<Buffer> {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.writableKey(), iv);
    cipher.setAAD(Buffer.from(name, "utf8"));
    const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  async decrypt(name: string, ciphertext: Buffer): Promise<DecryptedSecret> {
    if (!this.key || ciphertext.length < IV_BYTES + TAG_BYTES) throw new SecretUnreadableError();
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, ciphertext.subarray(0, IV_BYTES));
      decipher.setAAD(Buffer.from(name, "utf8"));
      decipher.setAuthTag(ciphertext.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const plaintext = Buffer.concat([
        decipher.update(ciphertext.subarray(IV_BYTES + TAG_BYTES)),
        decipher.final(),
      ]).toString("utf8");
      return { plaintext, shouldReEncrypt: false };
    } catch {
      throw new SecretUnreadableError();
    }
  }

  private writableKey(): Buffer {
    if (!this.key) {
      throw new SecretStorageUnavailableError(
        `Can't save the SimpleFIN token: the server has no ${SECRETS_KEY_ENV_VAR}. Set it to 64 hex characters (32 random bytes).`,
      );
    }
    return this.key;
  }
}

/** Household secrets (provider tokens), encrypted at rest in the household's own database. */
export class SecretStore {
  constructor(
    private repo: HouseholdSecretRepository,
    private cipher: SecretCipher,
  ) {}

  /** Lets a caller refuse before spending something one-shot, like a SimpleFIN setup token. */
  async assertWritable(): Promise<void> {
    await this.cipher.assertWritable();
  }

  /** Without decrypting, so a secret saved on another computer still counts. */
  async has(name: string): Promise<boolean> {
    return (await this.repo.get(name)) !== null;
  }

  async get(name: string): Promise<string | null> {
    const ciphertext = await this.repo.get(name);
    if (!ciphertext) return null;
    const { plaintext, shouldReEncrypt } = await this.cipher.decrypt(name, ciphertext);
    if (shouldReEncrypt) await this.reEncrypt(name, ciphertext, plaintext);
    return plaintext;
  }

  async set(name: string, value: string): Promise<void> {
    await this.repo.set(name, await this.cipher.encrypt(name, value));
  }

  private async reEncrypt(name: string, current: Buffer, plaintext: string): Promise<void> {
    try {
      await this.repo.replace(name, current, await this.cipher.encrypt(name, plaintext));
    } catch {
      // The old ciphertext still decrypts, so keep it and try again on the next read.
    }
  }

  async delete(name: string): Promise<void> {
    await this.repo.delete(name);
  }
}

/** Desktop keeps secrets in the OS keychain; server mode has no keychain, so it uses the deployment's key. */
export function createSecretCipher(options: {
  serverMode: boolean;
  secretsKey: string | undefined;
  safeStorage: SafeStorageLike | undefined;
}): SecretCipher {
  return options.serverMode
    ? new AesGcmSecretCipher(options.secretsKey)
    : new SafeStorageSecretCipher(options.safeStorage);
}

/** Electron's safeStorage when running inside Electron; undefined under plain Node. */
export function loadElectronSafeStorage(): SafeStorageLike | undefined {
  if (!process.versions.electron) return undefined;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("electron").safeStorage as SafeStorageLike;
}
