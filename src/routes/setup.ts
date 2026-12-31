/**
 * First-run bootstrap route for self-hosted server mode (#204).
 *
 * `HouseholdRegistry.createHousehold()`/`.addMember()`/
 * `.provisionHouseholdDatabase()` and `AuthService.setPassword()` already do
 * this work end to end — they were only ever exercised in
 * `test/HouseholdRegistry.test.js`, never reachable over HTTP. A fresh
 * `FIFORE_DATA_DIR` (or a fresh Docker container from #124) boots with zero
 * households and zero members, and had no path forward from `/login`.
 *
 * Gated to only work while the registry has zero households: once the first
 * one exists, GET and POST both 404, the same "does not exist" posture
 * `refuseUnlessServerMode()` uses in the other direction. That is what keeps
 * this from ever being a second-household signup path, and from being usable
 * as an oracle for "has this instance already been set up" (a 403 would
 * answer that; a 404 does not distinguish it from every other route that
 * simply isn't there).
 */

import { Router, Request, Response } from "express";
import { AuthService } from "../auth/AuthService";
import { HouseholdRegistry } from "../database/HouseholdRegistry";
import { renderSetupView } from "../views/SetupView";
import { refuseUnlessServerMode } from "./auth";

export interface SetupRouterOptions {
  registry: HouseholdRegistry;
  authService: AuthService;
  /** See AuthRouterOptions.serverMode — same default, same reasoning. */
  serverMode?: boolean;
}

/**
 * True once any household exists — the point past which /setup is gone.
 *
 * No TOCTOU gap between this check and the `createHousehold()` call below:
 * both are synchronous better-sqlite3 calls on Node's single-threaded event
 * loop, so nothing else can interleave between that check and that insert
 * within one request — only that prefix is atomic, not the whole handler.
 * A second concurrent request can still interleave *after* the first's
 * `createHousehold()` commits (during the awaited `addMember`/`setPassword`/
 * `provisionHouseholdDatabase` steps that follow) — but by then its own
 * `alreadyProvisioned()` check already sees the first request's committed
 * row and 404s, which is exactly the two-tab race the test below covers.
 */
function alreadyProvisioned(registry: HouseholdRegistry): boolean {
  return registry.listHouseholds().length > 0;
}

export function createSetupRouter(options: SetupRouterOptions): Router {
  const { registry, authService } = options;
  const serverMode = options.serverMode ?? true;
  const router = Router();

  router.get("/setup", (req: Request, res: Response) => {
    if (refuseUnlessServerMode(serverMode, req, res)) return;
    if (alreadyProvisioned(registry)) {
      res.status(404).send("Not found");
      return;
    }
    res.send(renderSetupView({}));
  });

  router.post("/setup", async (req: Request, res: Response) => {
    if (refuseUnlessServerMode(serverMode, req, res)) return;

    // Re-checked on POST, not just GET: two tabs can both load the
    // zero-households form before either submits. The second submit to
    // land here must not create a second household — it 404s exactly like a
    // fresh GET would once the first submit already won.
    if (alreadyProvisioned(registry)) {
      res.status(404).send("Not found");
      return;
    }

    const householdName =
      typeof req.body?.householdName === "string"
        ? req.body.householdName.trim()
        : "";
    const displayName =
      typeof req.body?.displayName === "string"
        ? req.body.displayName.trim()
        : "";
    const email =
      typeof req.body?.email === "string" ? req.body.email.trim() : "";
    const password =
      typeof req.body?.password === "string" ? req.body.password : "";

    if (!householdName || !displayName || !email || !password) {
      res
        .status(400)
        .send(
          renderSetupView({
            error: "All fields are required.",
          }),
        );
      return;
    }

    try {
      // The whole create-household-with-credential-and-provision sequence,
      // and its rollback on failure, lives in AuthService.bootstrapFirstHousehold()
      // — this route only gates when it's reachable and validates input.
      await authService.bootstrapFirstHousehold({
        householdName,
        displayName,
        email,
        password,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Setup failed.";
      res.status(400).send(renderSetupView({ error: message }));
      return;
    }

    res.redirect("/login");
  });

  return router;
}
