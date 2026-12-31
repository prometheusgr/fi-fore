/**
 * Per-request service resolution for route handlers.
 *
 * Route handlers call `servicesFor(req).get(...)` instead of the module-level
 * `getService(...)`. The only thing that changes is where the service reference
 * comes from:
 *
 * - **Server mode** — the household-resolution middleware has attached a
 *   container scoped to the requesting household's database, and that is what
 *   comes back. Two households hitting the same route get their own data.
 * - **Desktop/Electron** — no middleware runs, so this returns the process
 *   singleton, which is exactly what `getService()` returned. Desktop behavior
 *   is unchanged.
 *
 * The fallback is what makes the route conversion safe to do in one mechanical
 * pass: every converted handler keeps working on desktop with no server-mode
 * wiring in place, and starts honoring the per-request container the moment
 * the middleware is mounted.
 *
 * That fallback is only safe while the process really is the desktop app. In
 * server mode it would hand an authenticated household the desktop database —
 * silently, with no error and no log line — for any request path the household
 * middleware does not cover: a route mounted before the middleware, a router on
 * a path it is not applied to, or a route added later without it. So when
 * `Features.SERVER_MODE` is set these accessors throw instead of falling back,
 * turning a missing container into a 500 at the seam rather than a
 * cross-household read (#161).
 */

import { Request } from "express";
import { ServiceContainer } from "./ServiceContainer";
import { DatabaseManager } from "../database/DatabaseManager";
import { Features } from "../config/features";

/**
 * Thrown when a request reaches a service accessor in server mode without the
 * household middleware having attached a container. Always a wiring bug — the
 * route is mounted outside the middleware's coverage.
 */
export class MissingRequestContextError extends Error {
  constructor(accessor: string, property: string) {
    super(
      `${accessor}() was called in server mode but no ${property} was attached ` +
        `to the request. The household-resolution middleware does not cover this ` +
        `route, so falling back to the process singleton would serve the desktop ` +
        `database. Mount the route behind createHouseholdContextMiddleware().`,
    );
    this.name = "MissingRequestContextError";
  }
}

/** The container this request should resolve services from */
export function servicesFor(req: Pick<Request, "services">): ServiceContainer {
  if (req.services) return req.services;
  if (Features.SERVER_MODE) {
    throw new MissingRequestContextError("servicesFor", "req.services");
  }
  return ServiceContainer.getInstance();
}

/**
 * The database connection this request should use for raw SQL.
 *
 * The same server-mode/desktop split as `servicesFor`. A handler that reaches
 * for `DatabaseManager.getInstance()` directly would write to the desktop
 * database while serving a household, so any route doing its own SQL resolves
 * through here instead.
 *
 * @param req - The Express request. Only `req.dbManager` is read, so a plain
 *              object works in tests.
 */
export function databaseFor(req: Pick<Request, "dbManager">): DatabaseManager {
  if (req.dbManager) return req.dbManager;
  if (Features.SERVER_MODE) {
    throw new MissingRequestContextError("databaseFor", "req.dbManager");
  }
  return DatabaseManager.getInstance();
}
