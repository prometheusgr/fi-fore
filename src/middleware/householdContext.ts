/**
 * Household-resolution middleware (server mode only).
 *
 * Turns an authenticated request into the services that read and write that
 * household's own database:
 *
 *   request -> household id -> DatabaseManager -> ServiceContainer -> req
 *
 * Deliberately NOT wired into the Electron/desktop server path. The desktop
 * build serves exactly one household out of one database file and keeps
 * resolving services through the `ServiceContainer` singleton, unchanged.
 *
 * A container is built per request rather than cached per household. Caching
 * would be cheap but unsound: `DatabaseManager` evicts least-recently-used
 * household connections under a cap, and a cached container's repositories
 * hold their manager, so a cached container can outlive the connection it
 * points at and serve requests from a closed database. Building per request
 * keeps that impossible by construction. The expensive part — the file handle
 * and migrations — still lives in `DatabaseManager`'s own cache; a container
 * is a map of lazy factories, so a request only constructs the services it
 * actually touches.
 */

import { Request, Response, NextFunction, RequestHandler } from "express";
import { DatabaseManager } from "../database/DatabaseManager";
import { ServiceContainer } from "../core/ServiceContainer";
import { AppError, BadRequestError, NotFoundError } from "../errors/AppError";

/** Per-request household context attached by this middleware */
export interface HouseholdContext {
  householdId: string;
  dbManager: DatabaseManager;
  services: ServiceContainer;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Normalized id of the household this request is scoped to. */
      householdId?: string;
      /** The resolved household's database connection. */
      dbManager?: DatabaseManager;
      /** Container resolving services against this household's database. */
      services?: ServiceContainer;
      /** Set by `sessionAuth` middleware (#107) from the session cookie */
      auth?: { householdId?: unknown; memberId?: number };
    }
  }
}

export interface HouseholdContextOptions {
  /**
   * Extracts the household id from a request. Defaults to `req.auth.householdId`,
   * which `sessionAuth` middleware (#107, src/middleware/sessionAuth.ts) sets
   * from the session cookie.
   *
   * Kept injectable rather than hardcoded to that default: this keeps the
   * middleware testable in isolation, and leaves room for a route to resolve
   * household context some other way (e.g. a header, for machine-to-machine
   * use) without reopening this file.
   */
  resolveHouseholdId?: (req: Request) => unknown;
}

/** Build the household-resolution middleware */
export function createHouseholdContextMiddleware(
  options: HouseholdContextOptions = {},
): RequestHandler {
  const resolveHouseholdId =
    options.resolveHouseholdId ?? ((req: Request) => req.auth?.householdId);

  return function householdContext(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): void {
    let rawHouseholdId: unknown;
    try {
      rawHouseholdId = resolveHouseholdId(req);
    } catch (err) {
      next(err);
      return;
    }

    // Any falsy value means "no id", including false and 0: those reach here
    // from a resolver reading an absent field, so 401 is the honest answer
    // rather than "malformed".
    if (!rawHouseholdId) {
      // AppError, not a local error class: the shared errorHandler reads the
      // status off AppError.statusCode and sends 500 for anything else, so a
      // bespoke error type here would turn both rejections into 500s.
      next(
        new AppError(
          401,
          "No household id on request; cannot resolve household services.",
          "UNAUTHORIZED",
        ),
      );
      return;
    }

    if (!DatabaseManager.isValidHouseholdId(rawHouseholdId)) {
      // Deliberately does not echo the rejected value back to the client.
      next(new BadRequestError("Invalid household id."));
      return;
    }

    const householdId = (rawHouseholdId as string).toLowerCase();

    // Resolution must not double as provisioning. getInstanceForHousehold()
    // creates the database file (and runs every migration) for any id it
    // accepts, so without this check a mistyped id would open a brand-new
    // empty household and report success — indistinguishable, to the user,
    // from every account in their household having vanished. It would also
    // let one bogus request per id run a full migration.
    //
    // Households become real through Epic 03's household/member model
    // (#106/#107); by the time an id reaches this middleware it came from an
    // authenticated session for a household that already exists.
    // isProvisionedHousehold stats this one directory rather than enumerating
    // the households root, so resolution stays O(1) per request.
    if (!DatabaseManager.isProvisionedHousehold(householdId)) {
      // Does not echo the id, for the same reason the malformed branch above
      // does not: a response that names the id it rejected is a household
      // existence oracle. NotFoundError appends its second argument to the
      // message, so it is deliberately omitted.
      next(new NotFoundError("Household"));
      return;
    }

    try {
      const dbManager = DatabaseManager.getInstanceForHousehold(rawHouseholdId);
      req.householdId = householdId;
      req.dbManager = dbManager;
      req.services = ServiceContainer.forDatabase(dbManager);
      next();
    } catch (err) {
      next(err);
    }
  };
}
