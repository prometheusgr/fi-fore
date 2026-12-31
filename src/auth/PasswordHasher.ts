/**
 * Password hashing for server-mode login (#107).
 *
 * Uses Node's built-in `crypto.scrypt` rather than an added dependency
 * (bcrypt/argon2): scrypt is OWASP's recommended KDF when a dedicated
 * password-hashing library isn't already in the stack, and the standard
 * library gives it to us with no new native module to build and ship
 * alongside better-sqlite3 — Simplicity/Maintenance over adding a dependency
 * for what Node already does well.
 *
 * Each hash embeds its own salt and cost parameters as a self-describing
 * string: "scrypt$N$r$p$<salt-hex>$<hash-hex>". Embedding the parameters
 * means tightening them later is not a migration — old hashes keep verifying
 * against the parameters they were created with, and new hashes pick up
 * SCRYPT_PARAMS automatically.
 */

import * as crypto from "node:crypto";

/**
 * scrypt cost parameters. Deliberate fixed constants, not a setting — no
 * user would reasonably tune these, and OWASP's current guidance (N=2^17,
 * r=8, p=1) is exactly what these encode. They are embedded in every stored
 * hash (see module doc) specifically so they *can* change later without
 * invalidating existing hashes.
 */
const SCRYPT_PARAMS = {
  /** CPU/memory cost, as a power of two. */
  N: 131072, // 2^17
  /** Block size. */
  r: 8,
  /** Parallelization. */
  p: 1,
} as const;

/** Derived key length, in bytes. */
const KEY_LENGTH = 64;

/** Random salt length, in bytes. */
const SALT_LENGTH = 16;

function scryptDerive(
  password: string,
  salt: Buffer,
  params: { N: number; r: number; p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      KEY_LENGTH,
      { N: params.N, r: params.r, p: params.p, maxmem: 256 * 1024 * 1024 },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      },
    );
  });
}

/** Hash a plaintext password into a self-describing, salted scrypt string. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const derived = await scryptDerive(password, salt, SCRYPT_PARAMS);
  return [
    "scrypt",
    SCRYPT_PARAMS.N,
    SCRYPT_PARAMS.r,
    SCRYPT_PARAMS.p,
    salt.toString("hex"),
    derived.toString("hex"),
  ].join("$");
}

/** Verify a plaintext password against a stored hash string */
export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash?.split("$");
  if (!parts || parts.length !== 6 || parts[0] !== "scrypt") return false;

  const [, nStr, rStr, pStr, saltHex, hashHex] = parts;
  const N = Number.parseInt(nStr, 10);
  const r = Number.parseInt(rStr, 10);
  const p = Number.parseInt(pStr, 10);
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) {
    return false;
  }

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltHex, "hex");
    expected = Buffer.from(hashHex, "hex");
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;

  let actual: Buffer;
  try {
    actual = await scryptDerive(password, salt, { N, r, p });
  } catch {
    // Malformed params (e.g. N not a power of two) throw synchronously from
    // crypto.scrypt — treat exactly like any other unparseable hash.
    return false;
  }

  // Constant-time compare: a length mismatch on its own can't feed
  // timingSafeEqual, but returning early on it leaks nothing beyond what an
  // attacker could already infer from KEY_LENGTH being fixed.
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}
