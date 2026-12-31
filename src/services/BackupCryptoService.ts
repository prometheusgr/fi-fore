import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppError, ValidationError } from "../errors/AppError";

type FileHandle = fs.promises.FileHandle;

export const BACKUP_MAGIC = "FIFOREBK";
export const BACKUP_FORMAT_VERSION = 1;
// 1 MiB plaintext per sealed chunk: memory stays flat whatever the database size.
export const BACKUP_CHUNK_SIZE = 1024 * 1024;
export const DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE = "Wrong passphrase or damaged file.";

const CIPHER_AES_256_GCM = 1;
const KDF_SCRYPT = 1;
const PAYLOAD_SQLITE_DATABASE = 1;

// OWASP scrypt guidance (128 MiB, ~0.5 s); stored per file so it can rise without a format change.
const SCRYPT_PARAMS: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };
// Clamp on params read from a file: a crafted header must not exhaust memory or CPU before we refuse it.
const SCRYPT_LIMITS = { minN: 2 ** 14, maxN: 2 ** 18, maxR: 16, maxP: 4, maxMemoryBytes: 256 * 1024 * 1024 };
const MIN_CHUNK_SIZE = 1024;
const MAX_CHUNK_SIZE = 16 * 1024 * 1024;
const MAX_METADATA_LENGTH = 4096;

const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const NONCE_PREFIX_LENGTH = 8;
const TAG_LENGTH = 16;
const MAX_CHUNK_INDEX = 0xffffffff;

const OFFSET = { version: 8, cipher: 10, kdf: 11, N: 12, r: 16, p: 20, salt: 24, noncePrefix: 40, chunkSize: 48, payloadKind: 52, metadataLength: 53 };
const FIXED_HEADER_LENGTH = 55;

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

export interface BackupMetadata {
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
}

export interface EncryptedBackupHeader {
  formatVersion: number;
  scrypt: ScryptParams;
  chunkSize: number;
  payloadKind: number;
  metadata: BackupMetadata;
}

interface ParsedHeader {
  header: EncryptedBackupHeader;
  salt: Buffer;
  noncePrefix: Buffer;
  bytes: Buffer;
}

export class BackupDecryptError extends AppError {
  constructor() {
    super(400, DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE, "BACKUP_DECRYPT_FAILED");
  }
}

export class UnsupportedBackupFormatError extends AppError {
  constructor(detail: string) {
    super(409, `This backup was made by a newer version of fi-fore (${detail}). Update fi-fore, then restore it.`, "BACKUP_FORMAT_UNSUPPORTED");
  }
}

export class BackupNotEncryptedError extends AppError {
  constructor() {
    super(400, "This backup isn't encrypted.", "BACKUP_NOT_ENCRYPTED");
  }
}

function assertPassphrase(passphrase: unknown): asserts passphrase is string {
  if (typeof passphrase !== "string" || passphrase.length === 0) {
    throw new ValidationError("Enter a passphrase.");
  }
}

function assertMetadata(metadata: { appVersion: string; schemaVersion: number }): void {
  if (typeof metadata?.appVersion !== "string" || !Number.isInteger(metadata.schemaVersion) || metadata.schemaVersion < 0) {
    throw new ValidationError("Backup metadata needs an app version and a schema version.");
  }
}

function scryptMemoryBytes({ N, r, p }: ScryptParams): number {
  return 128 * r * (N + p + 2);
}

function isAllowedScrypt(params: ScryptParams): boolean {
  const { N, r, p } = params;
  const powerOfTwo = (N & (N - 1)) === 0;
  return powerOfTwo && N >= SCRYPT_LIMITS.minN && N <= SCRYPT_LIMITS.maxN
    && r >= 1 && r <= SCRYPT_LIMITS.maxR && p >= 1 && p <= SCRYPT_LIMITS.maxP
    && scryptMemoryBytes(params) <= SCRYPT_LIMITS.maxMemoryBytes;
}

function deriveKey(passphrase: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const secret = Buffer.from(passphrase.normalize("NFC"), "utf8");
  return new Promise((resolve, reject) => {
    crypto.scrypt(secret, salt, KEY_LENGTH, { ...params, maxmem: scryptMemoryBytes(params) + 1024 * 1024 }, (err, key) => {
      secret.fill(0);
      if (err) reject(err);
      else resolve(key);
    });
  });
}

function buildHeader(metadata: BackupMetadata, salt: Buffer, noncePrefix: Buffer): Buffer {
  const metadataBytes = Buffer.from(JSON.stringify(metadata), "utf8");
  const fixed = Buffer.alloc(FIXED_HEADER_LENGTH);
  fixed.write(BACKUP_MAGIC, 0, "latin1");
  fixed.writeUInt16BE(BACKUP_FORMAT_VERSION, OFFSET.version);
  fixed.writeUInt8(CIPHER_AES_256_GCM, OFFSET.cipher);
  fixed.writeUInt8(KDF_SCRYPT, OFFSET.kdf);
  fixed.writeUInt32BE(SCRYPT_PARAMS.N, OFFSET.N);
  fixed.writeUInt32BE(SCRYPT_PARAMS.r, OFFSET.r);
  fixed.writeUInt32BE(SCRYPT_PARAMS.p, OFFSET.p);
  salt.copy(fixed, OFFSET.salt);
  noncePrefix.copy(fixed, OFFSET.noncePrefix);
  fixed.writeUInt32BE(BACKUP_CHUNK_SIZE, OFFSET.chunkSize);
  fixed.writeUInt8(PAYLOAD_SQLITE_DATABASE, OFFSET.payloadKind);
  fixed.writeUInt16BE(metadataBytes.length, OFFSET.metadataLength);
  const emptyKeyslotArea = Buffer.alloc(2);
  return Buffer.concat([fixed, metadataBytes, emptyKeyslotArea]);
}

async function readAt(handle: FileHandle, length: number, position: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return filled === length ? buffer : buffer.subarray(0, filled);
}

async function readExactly(handle: FileHandle, length: number, position: number): Promise<Buffer> {
  const buffer = await readAt(handle, length, position);
  if (buffer.length !== length) throw new BackupDecryptError();
  return buffer;
}

function parseMetadata(bytes: Buffer): BackupMetadata {
  let value: Partial<BackupMetadata>;
  try {
    value = JSON.parse(bytes.toString("utf8")) as Partial<BackupMetadata>;
  } catch {
    throw new BackupDecryptError();
  }
  const valid = typeof value?.appVersion === "string" && typeof value.createdAt === "string"
    && Number.isInteger(value.schemaVersion) && (value.schemaVersion as number) >= 0;
  if (!valid) throw new BackupDecryptError();
  return { appVersion: value.appVersion!, schemaVersion: value.schemaVersion!, createdAt: value.createdAt! };
}

function parseFixedHeader(fixed: Buffer): Omit<EncryptedBackupHeader, "metadata"> {
  const formatVersion = fixed.readUInt16BE(OFFSET.version);
  const cipher = fixed.readUInt8(OFFSET.cipher);
  const kdf = fixed.readUInt8(OFFSET.kdf);
  const payloadKind = fixed.readUInt8(OFFSET.payloadKind);
  if (cipher !== CIPHER_AES_256_GCM || kdf !== KDF_SCRYPT || payloadKind !== PAYLOAD_SQLITE_DATABASE) {
    throw new UnsupportedBackupFormatError(`cipher ${cipher}, key derivation ${kdf}, payload ${payloadKind}`);
  }
  const scrypt = { N: fixed.readUInt32BE(OFFSET.N), r: fixed.readUInt32BE(OFFSET.r), p: fixed.readUInt32BE(OFFSET.p) };
  const chunkSize = fixed.readUInt32BE(OFFSET.chunkSize);
  if (!isAllowedScrypt(scrypt) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) throw new BackupDecryptError();
  return { formatVersion, scrypt, chunkSize, payloadKind };
}

async function hasMagic(handle: FileHandle): Promise<boolean> {
  const magic = await readAt(handle, BACKUP_MAGIC.length, 0);
  return magic.toString("latin1") === BACKUP_MAGIC;
}

async function parseHeader(handle: FileHandle): Promise<ParsedHeader | null> {
  if (!(await hasMagic(handle))) return null;
  const version = (await readExactly(handle, 2, OFFSET.version)).readUInt16BE(0);
  if (version !== BACKUP_FORMAT_VERSION) throw new UnsupportedBackupFormatError(`encryption format v${version}`);
  const fixed = await readExactly(handle, FIXED_HEADER_LENGTH, 0);
  const fields = parseFixedHeader(fixed);
  const metadataLength = fixed.readUInt16BE(OFFSET.metadataLength);
  if (metadataLength > MAX_METADATA_LENGTH) throw new BackupDecryptError();
  const metadataBytes = await readExactly(handle, metadataLength, FIXED_HEADER_LENGTH);
  const keyslotLengthAt = FIXED_HEADER_LENGTH + metadataLength;
  const keyslotLength = (await readExactly(handle, 2, keyslotLengthAt)).readUInt16BE(0);
  const headerLength = keyslotLengthAt + 2 + keyslotLength;
  const bytes = await readExactly(handle, headerLength, 0);
  return {
    header: { ...fields, metadata: parseMetadata(metadataBytes) },
    salt: Buffer.from(fixed.subarray(OFFSET.salt, OFFSET.salt + SALT_LENGTH)),
    noncePrefix: Buffer.from(fixed.subarray(OFFSET.noncePrefix, OFFSET.noncePrefix + NONCE_PREFIX_LENGTH)),
    bytes,
  };
}

function chunkNonce(noncePrefix: Buffer, index: number): Buffer {
  const nonce = Buffer.alloc(NONCE_PREFIX_LENGTH + 4);
  noncePrefix.copy(nonce, 0);
  nonce.writeUInt32BE(index, NONCE_PREFIX_LENGTH);
  return nonce;
}

// Index and final flag in the AAD make reordering, dropping or appending chunks fail authentication.
function chunkAad(headerBytes: Buffer, index: number, final: boolean): Buffer {
  const trailer = Buffer.alloc(5);
  trailer.writeUInt32BE(index, 0);
  trailer.writeUInt8(final ? 1 : 0, 4);
  return Buffer.concat([headerBytes, trailer]);
}

function sealChunk(key: Buffer, parsed: Pick<ParsedHeader, "bytes" | "noncePrefix">, index: number, final: boolean, plaintext: Buffer): Buffer {
  const cipher = crypto.createCipheriv("aes-256-gcm", key, chunkNonce(parsed.noncePrefix, index), { authTagLength: TAG_LENGTH });
  cipher.setAAD(chunkAad(parsed.bytes, index, final));
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

function openChunk(key: Buffer, parsed: ParsedHeader, index: number, final: boolean, sealed: Buffer): Buffer {
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, chunkNonce(parsed.noncePrefix, index), { authTagLength: TAG_LENGTH });
    decipher.setAAD(chunkAad(parsed.bytes, index, final));
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_LENGTH));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_LENGTH)), decipher.final()]);
  } catch {
    throw new BackupDecryptError();
  }
}

async function encryptChunks(input: FileHandle, output: FileHandle, key: Buffer, parsed: Pick<ParsedHeader, "bytes" | "noncePrefix">): Promise<void> {
  let position = 0;
  let current = await readAt(input, BACKUP_CHUNK_SIZE, position);
  for (let index = 0; ; index++) {
    if (index > MAX_CHUNK_INDEX) throw new Error("Backup is too large to encrypt.");
    position += current.length;
    const next = current.length === BACKUP_CHUNK_SIZE ? await readAt(input, BACKUP_CHUNK_SIZE, position) : Buffer.alloc(0);
    const final = next.length === 0;
    await output.write(sealChunk(key, parsed, index, final, current));
    if (final) return;
    current = next;
  }
}

async function decryptChunks(input: FileHandle, output: FileHandle, key: Buffer, parsed: ParsedHeader): Promise<void> {
  const { size } = await input.stat();
  const sealedChunkLength = parsed.header.chunkSize + TAG_LENGTH;
  let position = parsed.bytes.length;
  if (position >= size) throw new BackupDecryptError();
  for (let index = 0; position < size; index++) {
    const length = Math.min(sealedChunkLength, size - position);
    if (length < TAG_LENGTH || index > MAX_CHUNK_INDEX) throw new BackupDecryptError();
    const final = position + length === size;
    const sealed = await readExactly(input, length, position);
    await output.write(openChunk(key, parsed, index, final, sealed));
    position += length;
  }
}

// Temp name beside dest, renamed only on success, so dest never holds a partial file.
async function writeAtomically(dest: string, write: (output: FileHandle) => Promise<void>): Promise<void> {
  const temp = path.join(path.dirname(dest), `.${path.basename(dest)}.${crypto.randomUUID()}.partial`);
  const output = await fs.promises.open(temp, "wx", 0o600);
  let open = true;
  try {
    await write(output);
    await output.sync();
    await output.close();
    open = false;
    await fs.promises.rename(temp, dest);
  } catch (err) {
    if (open) await output.close().catch(() => undefined);
    await fs.promises.rm(temp, { force: true });
    throw err;
  }
}

async function withFile<T>(file: string, use: (handle: FileHandle) => Promise<T>): Promise<T> {
  const handle = await fs.promises.open(file, "r");
  try {
    return await use(handle);
  } finally {
    await handle.close();
  }
}

export async function isEncryptedBackup(file: string): Promise<boolean> {
  return withFile(file, hasMagic);
}

export async function readHeader(file: string): Promise<EncryptedBackupHeader | null> {
  const parsed = await withFile(file, parseHeader);
  return parsed ? parsed.header : null;
}

export async function encryptFile(src: string, dest: string, passphrase: string, metadata: { appVersion: string; schemaVersion: number }): Promise<void> {
  assertPassphrase(passphrase);
  assertMetadata(metadata);
  const salt = crypto.randomBytes(SALT_LENGTH);
  const noncePrefix = crypto.randomBytes(NONCE_PREFIX_LENGTH);
  // eslint-disable-next-line no-restricted-syntax -- stored instant; the zone marker keeps it unambiguous in any reader
  const fullMetadata = { appVersion: metadata.appVersion, schemaVersion: metadata.schemaVersion, createdAt: new Date().toISOString() };
  const bytes = buildHeader(fullMetadata, salt, noncePrefix);
  const key = await deriveKey(passphrase, salt, SCRYPT_PARAMS);
  try {
    await withFile(src, (input) => writeAtomically(dest, async (output) => {
      await output.write(bytes);
      await encryptChunks(input, output, key, { bytes, noncePrefix });
    }));
  } finally {
    key.fill(0);
  }
}

export async function decryptFile(src: string, dest: string, passphrase: string): Promise<EncryptedBackupHeader> {
  assertPassphrase(passphrase);
  return withFile(src, async (input) => {
    const parsed = await parseHeader(input);
    if (!parsed) throw new BackupNotEncryptedError();
    const key = await deriveKey(passphrase, parsed.salt, parsed.header.scrypt);
    try {
      await writeAtomically(dest, (output) => decryptChunks(input, output, key, parsed));
      return parsed.header;
    } finally {
      key.fill(0);
    }
  });
}
