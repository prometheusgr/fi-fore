/**
 * Standalone server for testing
 * Starts only the Express server without Electron
 * Uses a separate test database to avoid conflicts
 *
 * This is a test harness, not the server deployment target: it serves a single
 * household out of one test database, so it deliberately leaves
 * FIFORE_SERVER_MODE unset and keeps the desktop singleton fallback.
 *
 * The real multi-household entrypoint is `server-production.ts` (#109). It
 * sets FIFORE_SERVER_MODE=true before importing ./server, which mounts
 * createHouseholdContextMiddleware() across the app's routes and makes
 * servicesFor/databaseFor fail closed on any route that middleware does not
 * cover (#161) — without the flag those routes silently serve the desktop
 * database. Run it with `npm run server:production`; this file stays a
 * single-household harness for Playwright.
 */

// Set test database path BEFORE importing server
import path from "node:path";
if (!process.env.TEST_DB_PATH) {
  process.env.TEST_DB_PATH = path.join(
    process.cwd(),
    "data",
    "playwright_tests.sqlite",
  );
}

// Import the server (this starts Express)
import "./server";

console.log("Standalone server started on http://localhost:3000");
console.log("Using test database:", process.env.TEST_DB_PATH);

// Keep the process alive
process.on("SIGINT", () => {
  console.log("Shutting down standalone server...");
  process.exit(0);
});
