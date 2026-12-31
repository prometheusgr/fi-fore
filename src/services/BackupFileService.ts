import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AppError, ConflictError, ValidationError } from "../errors/AppError";
import { decryptFile, encryptFile, isEncryptedBackup, readHeader } from "./BackupCryptoService";

export const PLAIN_BACKUP_EXTENSION = ".sqlite";
export const ENCRYPTED_BACKUP_EXTENSION = ".sqlite.enc";
// Short passphrases fall to offline guessing even through scrypt; 8 is the floor NIST SP 800-63B sets for memorized secrets.
export const MIN_PASSPHRASE_LENGTH = 8;
// Bounds the work one request can ask of the key derivation; far past any passphrase a person types.
export const MAX_PASSPHRASE_LENGTH = 1024;
// Each scrypt derivation takes 128 MiB; two at once caps what a server spends on them.
export const MAX_CONCURRENT_CRYPTO_JOBS = 2;
const TEMP_RM_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

export class PassphraseRequiredError extends AppError {
  constructor() {
    super(400, "This backup is encrypted. Enter its passphrase to restore it.", "BACKUP_PASSPHRASE_REQUIRED");
  }
}

export class NewerBackupSchemaError extends ConflictError {
  constructor(backupVersion: number, maxVersion: number) {
    super(
      `This backup was created with a newer version of fi-fore ` +
        `(schema v${backupVersion}, app supports up to v${maxVersion}). Please update the app before restoring.`,
    );
  }
}

export interface BackupWriter {
  backup(destPath: string): Promise<void>;
}

export interface BackupOptions {
  passphrase: string | null;
  appVersion: string;
  schemaVersion: number;
}

let activeCryptoJobs = 0;

async function withCryptoSlot<T>(work: () => Promise<T>): Promise<T> {
  if (activeCryptoJobs >= MAX_CONCURRENT_CRYPTO_JOBS) {
    throw new ConflictError("Another encrypted backup or restore is running. Wait for it to finish, then try again.");
  }
  activeCryptoJobs++;
  try {
    return await work();
  } finally {
    activeCryptoJobs--;
  }
}

// mkdtemp makes the folder owner-only, so a plaintext copy is never readable by other local users.
export async function withPrivateTempDir<T>(use: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-backup-"));
  try {
    return await use(dir);
  } finally {
    fs.rmSync(dir, TEMP_RM_OPTIONS);
  }
}

export function parseSchemaVersionFromFilename(filename: string): number | null {
  const match = path.basename(filename).match(/schema(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

/** The passphrase a backup request asks for, or null for a plain backup; refuses a mismatched confirm */
export function backupPassphraseFrom(passphrase: unknown, confirmPassphrase: unknown): string | null {
  if (passphrase === undefined || passphrase === null || passphrase === "") return null;
  if (typeof passphrase !== "string") throw new ValidationError("Enter the passphrase as text.");
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new ValidationError(`Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters, or leave it blank for a plain backup.`);
  }
  if (passphrase.length > MAX_PASSPHRASE_LENGTH) {
    throw new ValidationError(`Use a passphrase of at most ${MAX_PASSPHRASE_LENGTH} characters.`);
  }
  if (confirmPassphrase !== passphrase) throw new ValidationError("The passphrases don't match.");
  return passphrase;
}

/** The passphrase a restore request carries, or null when it carries none */
export function restorePassphraseFrom(passphrase: unknown): string | null {
  if (typeof passphrase !== "string" || passphrase === "") return null;
  if (passphrase.length > MAX_PASSPHRASE_LENGTH) throw new ValidationError(`Use a passphrase of at most ${MAX_PASSPHRASE_LENGTH} characters.`);
  return passphrase;
}

export function backupExtension(encrypted: boolean): string {
  return encrypted ? ENCRYPTED_BACKUP_EXTENSION : PLAIN_BACKUP_EXTENSION;
}

/** Writes a plain backup, or with a passphrase an encrypted one whose plaintext only ever sits in a private temp folder */
export async function writeBackup(db: BackupWriter, destPath: string, options: BackupOptions): Promise<void> {
  const { passphrase } = options;
  if (!passphrase) return db.backup(destPath);
  await withCryptoSlot(() =>
    withPrivateTempDir(async (dir) => {
      const plainPath = path.join(dir, `backup${PLAIN_BACKUP_EXTENSION}`);
      await db.backup(plainPath);
      await encryptFile(plainPath, destPath, passphrase, { appVersion: options.appVersion, schemaVersion: options.schemaVersion });
    }),
  );
}

function assertSupportedSchema(backupVersion: number | null, maxVersion: number): void {
  if (backupVersion !== null && backupVersion > maxVersion) throw new NewerBackupSchemaError(backupVersion, maxVersion);
}

/** Hands `use` a plain SQLite file; an encrypted one (by header) is schema-checked, then decrypted to a private temp */
export async function withRestoreSource<T>(
  sourcePath: string,
  passphrase: string | null,
  maxVersion: number,
  use: (plainPath: string) => Promise<T>,
): Promise<T> {
  if (!(await isEncryptedBackup(sourcePath))) {
    assertSupportedSchema(parseSchemaVersionFromFilename(sourcePath), maxVersion);
    return use(sourcePath);
  }
  const header = await readHeader(sourcePath);
  assertSupportedSchema(header ? header.metadata.schemaVersion : null, maxVersion);
  if (!passphrase) throw new PassphraseRequiredError();
  return withCryptoSlot(() =>
    withPrivateTempDir(async (dir) => {
      const plainPath = path.join(dir, `restore${PLAIN_BACKUP_EXTENSION}`);
      await decryptFile(sourcePath, plainPath, passphrase);
      return use(plainPath);
    }),
  );
}

/** True when the file starts with the encrypted-backup header; false when it can't be read */
export async function isEncryptedBackupFile(file: string): Promise<boolean> {
  try {
    return await isEncryptedBackup(file);
  } catch {
    return false;
  }
}
