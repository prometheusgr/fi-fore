/**
 * Session cookie signing for server-mode login (#107).
 *
 * The cookie carries only an opaque session id — never member or household
 * data — HMAC-signed so a client cannot forge or edit it into a different
 * session id and have the server accept it. The session id itself is looked
 * up against the `sessions` table (via `AuthService`), which is also what
 * makes it revocable: this module never decodes member/household identity
 * out of the cookie, only the session id the server already minted.
 *
 * Deliberately hand-rolled rather than reaching for the `cookie-parser`
 * middleware or `cookie-signature` package: both are already present
 * transitively (through express), but neither is a direct dependency, and
 * HMAC-sign-a-random-token is a dozen lines that keeps this auth surface
 * dependency-free end to end (paired with `PasswordHasher`'s use of
 * `crypto.scrypt` over an added hashing library).
 */

import * as crypto from "node:crypto";

/** Cookie name. Fixed, not configurable — nothing reads it besides this module. */
export const SESSION_COOKIE_NAME = "fifore_session";

function sign(value: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}

/** Produce the cookie value (id + signature) to send in Set-Cookie. */
export function signSessionCookie(sessionId: string, secret: string): string {
  const signature = sign(sessionId, secret);
  return `${sessionId}.${signature}`;
}

/**
 * Parse a signed session id back out of a raw `Cookie` request header.
 *
 * Returns null for: no cookie header, no session cookie present, a
 * malformed value, or a signature that does not match — callers treat all of
 * these as "not logged in", never distinguishing why.
 */
export function readSessionCookie(
  cookieHeader: string | undefined,
  secret: string,
): string | null {
  if (!cookieHeader) return null;

  const cookies = parseCookieHeader(cookieHeader);
  const raw = cookies[SESSION_COOKIE_NAME];
  if (!raw) return null;

  const separatorIndex = raw.lastIndexOf(".");
  if (separatorIndex <= 0 || separatorIndex === raw.length - 1) return null;

  const sessionId = raw.slice(0, separatorIndex);
  const signature = raw.slice(separatorIndex + 1);

  const expectedSignature = sign(sessionId, secret);
  const expectedBuffer = Buffer.from(expectedSignature, "hex");
  const actualBuffer = Buffer.from(signature, "hex");
  if (
    expectedBuffer.length !== actualBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, actualBuffer)
  ) {
    return null;
  }

  return sessionId;
}

function parseCookieHeader(header: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(value);
    } catch {
      result[key] = value;
    }
  }
  return result;
}
