/** Session cookie secret resolution for server mode (#107) */

/**
 * Environment variable carrying the HMAC secret used to sign session
 * cookies (see `src/auth/SessionCookie.ts`). Required whenever server mode
 * is active — there is no safe default, unlike a boolean feature flag.
 */
const SESSION_SECRET_ENV_VAR = "FIFORE_SESSION_SECRET";

/** Resolve the session cookie secret, throwing if server mode is active and none is configured */
export function getSessionSecret(): string {
  const secret = process.env[SESSION_SECRET_ENV_VAR];
  if (!secret) {
    throw new Error(
      `${SESSION_SECRET_ENV_VAR} must be set when running in server mode ` +
        "(FIFORE_SERVER_MODE=true). Generate one with, e.g., " +
        "`node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"`.",
    );
  }
  return secret;
}
