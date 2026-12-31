/**
 * Production server entry point — the real multi-household deployment target
 * (#109, Epic 04).
 *
 * Three entry points now boot the same Express app in `./server`, and they
 * are deliberately distinct:
 *
 * | Entry point            | Households | Auth           | Data directory          |
 * | ---------------------- | ---------- | -------------- | ----------------------- |
 * | `main.ts` (Electron)   | one        | none           | Electron userData       |
 * | `server-standalone.ts` | one        | none           | TEST_DB_PATH (scratch)  |
 * | `server-production.ts` | many       | session cookie | FIFORE_DATA_DIR         |
 *
 * `main.ts` is the desktop app: one local database, no login screen, and it
 * must never set FIFORE_SERVER_MODE. `server-standalone.ts` is a Playwright
 * harness — it serves one household out of one test database and also leaves
 * the flag unset, keeping the desktop singleton fallback. Neither is a
 * deployment target.
 *
 * This file is. It sets FIFORE_SERVER_MODE=true **before** importing
 * `./server`, which is what makes that module:
 *
 *   - open the household registry and mount sessionAuth + /login//logout,
 *   - mount `createHouseholdContextMiddleware()` across the app's routes, so
 *     each request resolves its own household's database, and
 *   - fail closed in `servicesFor`/`databaseFor` (#161) rather than serving
 *     the desktop database to any route the middleware does not cover.
 *
 * The import must stay below the env assignments: `./server` reads
 * `Features.SERVER_MODE` at module load, so importing it first would boot a
 * single-household desktop-shaped app that never mounts any of the above.
 * That is why this is its own entry point rather than a flag passed to an
 * existing one.
 */

// No top-level imports of app modules. `./config/features` snapshots
// process.env at module load, so anything importing it before the assignment
// below would capture SERVER_MODE as false and pass that stale value on.
// Everything this file needs is require()d after the env is set.

import nodePath from "node:path";

process.env.FIFORE_SERVER_MODE = "true";

/**
 * Fail before binding a port if the deployment is misconfigured.
 *
 * Both of these throw from deep inside startup otherwise — `getSessionSecret()`
 * when the auth router is built, `PathUtils.getDatabasePath()` on the first
 * database resolution — which surfaces as a stack trace mid-boot rather than
 * an answer to "what do I need to set?". Checking here keeps the whole
 * contract for running this server in one place.
 *
 * Deliberately no defaults, matching `src/config/serverAuth.ts`: a guessable
 * session secret lets an attacker mint cookies for any session, and a
 * defaulted data directory silently puts households somewhere the operator
 * did not choose. Security over Convenience.
 */
function requireServerConfiguration(): void {
  const usage =
    "  FIFORE_SESSION_SECRET  HMAC secret signing session cookies.\n" +
    "    Generate one with:\n" +
    "    node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"\n" +
    "  FIFORE_DATA_DIR        Absolute path to this deployment's data\n" +
    "    directory. Holds registry.sqlite and households/<id>/.\n";

  const missing = [
    "FIFORE_SESSION_SECRET",
    "FIFORE_DATA_DIR",
  ].filter((name) => !process.env[name]);

  if (missing.length > 0) {
    console.error(
      `Cannot start the production server: ${missing.join(" and ")} ` +
        `${missing.length === 1 ? "is" : "are"} not set.\n\n${usage}`,
    );
    process.exit(1);
  }

  // Checked here as well as in PathUtils: that guard throws from deep inside
  // HouseholdRegistry.open() during boot, which is the mid-startup stack
  // trace this preflight exists to replace.

  const dataDir = process.env.FIFORE_DATA_DIR as string;
  if (!nodePath.isAbsolute(dataDir)) {
    console.error(
      `Cannot start the production server: FIFORE_DATA_DIR must be an ` +
        `absolute path, got ${JSON.stringify(dataDir)}. A relative path ` +
        `resolves against the process's working directory, which is not a ` +
        `stable location for a deployment's data.\n\n${usage}`,
    );
    process.exit(1);
  }
}

requireServerConfiguration();

// Imported for its side effects: ./server builds the app and starts
// listening at module load. Required (not `import`ed at the top) so it runs
// after the env assignments above.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- reads process.env at load, so must load after the assignments above
const { Features } = require("./config/features");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- imported for its side effects, after the env assignments
require("./server");

console.log(
  `✓ fi-fore production server (multi-household)\n` +
    `  data directory: ${process.env.FIFORE_DATA_DIR}\n` +
    `  server mode:    ${Features.SERVER_MODE}`,
);
