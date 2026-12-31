/**
 * Login/session routes for server mode (#107).
 *
 * The desktop build never mounts this router and never sets
 * FIFORE_SERVER_MODE=true, so it gains zero new UI — the acceptance
 * criteria's "no auth added to the Electron desktop build" is enforced here
 * by the router simply not existing on that path, not by a runtime check
 * inside each handler.
 *
 * Flow: POST /login verifies credentials via AuthService, mints a session,
 * and signs it into a cookie. Every subsequent request's household context
 * comes from `sessionAuth` middleware reading that cookie — this router only
 * issues and destroys sessions, it does not resolve household data itself.
 */

import { Router, Request, Response } from "express";
import { AuthService, SESSION_TTL_MS } from "../auth/AuthService";
import {
  SESSION_COOKIE_NAME,
  signSessionCookie,
  readSessionCookie,
} from "../auth/SessionCookie";
import { renderLoginView } from "../views/LoginView";
import { HouseholdRegistry } from "../database/HouseholdRegistry";

export interface AuthRouterOptions {
  authService: AuthService;
  secret: string;
  /**
   * Whether these routes should be reachable at all. Defaults to true so a
   * router built directly (as tests do) behaves as requested; the real
   * mount point in server.ts passes `Features.SERVER_MODE` explicitly so the
   * desktop process — which never sets FIFORE_SERVER_MODE — never reaches
   * this file's routes even if it were mistakenly mounted.
   */
  serverMode?: boolean;
  /**
   * Used to detect the zero-households case (#204) so /login can point a
   * fresh, unprovisioned instance at /setup instead of rendering a form that
   * can never succeed. Required, not optional: an omitted registry would
   * silently drop that detection and reintroduce the exact dead-end #204
   * fixed, with nothing catching the mistake — every real caller already has
   * one in hand (it's the same registry AuthService itself was built from).
   */
  registry: HouseholdRegistry;
}

/**
 * 404, not 403: on the desktop build this route does not exist at all —
 * same policy as backup/restore's desktop-only guard in the other direction.
 * Exported for routes/setup.ts (#204), which gates the same way.
 */
export function refuseUnlessServerMode(
  serverMode: boolean,
  _req: Request,
  res: Response,
): boolean {
  if (serverMode) return false;
  res.status(404).send("Not found");
  return true;
}

export function createAuthRouter(options: AuthRouterOptions): Router {
  const { authService, secret, registry } = options;
  const serverMode = options.serverMode ?? true;
  const router = Router();

  router.get("/login", (req: Request, res: Response) => {
    if (refuseUnlessServerMode(serverMode, req, res)) return;

    // Redirect straight to /setup rather than showing a login form (or even
    // a callout linking to one) when nobody has bootstrapped this instance
    // yet (#204) — a fresh self-host with zero households has no account to
    // log into, so there is nothing for this screen to do but send the
    // visitor on. /setup itself re-checks this and 404s once it's done, so
    // this can't loop.
    if (registry.listHouseholds().length === 0) {
      res.redirect("/setup");
      return;
    }

    res.send(renderLoginView({}));
  });

  router.post("/login", async (req: Request, res: Response) => {
    if (refuseUnlessServerMode(serverMode, req, res)) return;

    const email = typeof req.body?.email === "string" ? req.body.email : "";
    const password =
      typeof req.body?.password === "string" ? req.body.password : "";

    const result = await authService.authenticate(email, password);
    if (!result) {
      // Same message and status for "no such email" and "wrong password" —
      // AuthService already collapses those cases so this route cannot
      // reintroduce the distinction by accident.
      res
        .status(401)
        .send(renderLoginView({ error: "Invalid email or password." }));
      return;
    }

    const session = await authService.createSession(
      result.member.id,
      result.householdId,
    );
    const cookieValue = signSessionCookie(session.id, secret);
    res.cookie(SESSION_COOKIE_NAME, cookieValue, {
      httpOnly: true,
      sameSite: "lax",
      secure: req.secure,
      maxAge: SESSION_TTL_MS,
    });
    res.redirect("/");
  });

  router.post("/logout", async (req: Request, res: Response) => {
    if (refuseUnlessServerMode(serverMode, req, res)) return;

    // Reuses the same verified read `sessionAuth` middleware does, rather
    // than trusting req.auth (set only when that middleware is mounted
    // ahead of this router) or re-parsing the cookie some other way.
    const sessionId = readSessionCookie(req.headers.cookie, secret);
    if (sessionId) await authService.destroySession(sessionId);

    res.clearCookie(SESSION_COOKIE_NAME);
    res.redirect("/login");
  });

  return router;
}
