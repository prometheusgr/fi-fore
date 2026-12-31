/**
 * Session-cookie authentication middleware (server mode only).
 *
 * Turns the signed session cookie into `req.auth.householdId`:
 *
 *   request -> session cookie -> AuthService.getSession() -> req.auth
 *
 * This is the whole of #107's obligation to `createHouseholdContextMiddleware()`
 * per docs/HOUSEHOLD_MEMBER_MODEL.md: that middleware already reads
 * `req.auth.householdId` and does the rest (resolves the DatabaseManager and
 * ServiceContainer), and needs no changes. Mount this middleware before it.
 *
 * Deliberately never rejects on its own. An invalid, missing, or expired
 * session simply leaves `req.auth` unset — `createHouseholdContextMiddleware()`
 * is what turns that into a 401 for routes that require it. Keeping this
 * middleware permissive is what lets `/login` (reachable while logged out)
 * sit in front of the same middleware stack as the authenticated routes.
 */

import { Request, Response, NextFunction, RequestHandler } from "express";
import { AuthService } from "../auth/AuthService";
import { readSessionCookie } from "../auth/SessionCookie";

export interface SessionAuthOptions {
  authService: AuthService;
  /** HMAC secret for verifying the signed session cookie. */
  secret: string;
}

/**
 * Build the session-auth middleware.
 *
 * `authService`/`secret` are constructor-injected rather than resolved from a
 * singleton for the same reason `createOnboardingRouter()`'s services are:
 * this keeps the middleware testable against a scratch registry, independent
 * of whatever registry the process would otherwise open.
 */
export function createSessionAuthMiddleware(
  options: SessionAuthOptions,
): RequestHandler {
  const { authService, secret } = options;

  return function sessionAuth(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): void {
    const sessionId = readSessionCookie(req.headers.cookie, secret);
    if (!sessionId) {
      next();
      return;
    }

    authService
      .getSession(sessionId)
      .then((session) => {
        if (session) {
          req.auth = {
            householdId: session.householdId,
            memberId: session.memberId,
          };
        }
        next();
      })
      .catch(next);
  };
}
