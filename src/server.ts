import express, { Request, Response } from "express";
import type { AddressInfo } from "node:net";
import { PathUtils } from "./utils/pathUtils";
import transactionRoutes from "./routes/transactions";
import categoryRoutes from "./routes/categories";
import categoryRulesRoutes from "./routes/categoryRules";
import categoryBudgetRoutes from "./routes/categoryBudget";
import transactionRowRoutes from "./routes/transactionRows";
import labelRoutes from "./routes/labels";
import labelReportRoutes from "./routes/labelReport";
import accountRoutes from "./routes/accounts";
import ownedAssetRoutes from "./routes/ownedAssets";
import forecastRoutes from "./routes/forecast";
import planImportRoutes from "./routes/planImport";
import recurringProposalRoutes from "./routes/recurringProposals";
import savingsGoalRoutes from "./routes/savingsGoals";
import workbookExportRoutes from "./routes/workbookExport";
import monthRoutes from "./routes/month";
import statementBalanceRoutes from "./routes/statement-balances";
import scenarioRoutes from "./routes/scenarios";
import reconciliationRoutes from "./routes/reconciliation";
import reconciliationPageRoutes from "./routes/reconciliationPages";
import daysRoutes from "./routes/days";
import transferRoutes from "./routes/transfers";
import budgetRulesRoutes from "./routes/budgetRules";
import creditSpendingRoutes from "./routes/creditSpending";
import yearsRoutes from "./routes/years";
import backupRoutes from "./routes/backup";
import bankImportRoutes from "./routes/bankImport";
import importBatchRoutes from "./routes/importBatches";
import banksRoutes from "./routes/banks";
import liveConnectionsRoutes from "./routes/liveConnections";
import setupHubRoutes from "./routes/setupHub";
import surpriseSettingsRoutes from "./routes/surpriseSettings";
import timeZoneSettingsRoutes from "./routes/timeZoneSettings";
import importerApiRoutes from "./routes/importerApi";
import {
  createOnboardingRouter,
  PREF_ONBOARDING_GUIDE_DISMISSED,
} from "./routes/onboarding";
import { createFirstRunRouter } from "./routes/firstRun";
import { createHomeRouter } from "./routes/home";
import { DatabaseManager } from "./database/DatabaseManager";
import { ServiceContainer } from "./core/ServiceContainer";
import { errorHandler } from "./middleware/errorHandler";
import { Features } from "./config/features";
import { bindHost } from "./config/bindHost";
import { getSessionSecret } from "./config/serverAuth";
import { HouseholdRegistry } from "./database/HouseholdRegistry";
import { AuthService } from "./auth/AuthService";
import { createAuthRouter } from "./routes/auth";
import { createSetupRouter } from "./routes/setup";
import { createSessionAuthMiddleware } from "./middleware/sessionAuth";
import { createHouseholdContextMiddleware } from "./middleware/householdContext";
import { appShellForPageLoads } from "./middleware/appShellForPageLoads";
import { createAppStylesheetRouter } from "./routes/appStylesheet";
import { localOriginGuard } from "./middleware/localOriginGuard";
import { withSampleHousehold } from "./middleware/sampleHouseholdContext";
import { createSampleHouseholdRouter } from "./routes/sampleHousehold";
import { sampleHouseholds } from "./services/SampleHouseholdSwitch";
import { RequestHandler } from "express";
// Configuration
const PORT = process.env.PORT ? Number.parseInt(process.env.PORT) : 3000;
const MAX_PORT = PORT + 10;

export let serverPort: number = PORT;

const app = express();

// Initialize ServiceContainer on application startup
// This sets up all dependency injection mappings
const container = ServiceContainer.getInstance();
container.initialize();
console.log("✓ Service Container initialized");

// Get the centralized database instance
const dbManager = DatabaseManager.getInstance();

if (!Features.SERVER_MODE) app.use(localOriginGuard());

// Serve static files
app.use(express.static(PathUtils.getPublicPath()));
// Household-free, like the static files above, so it sits ahead of householdContext.
app.use(createAppStylesheetRouter());
app.use(appShellForPageLoads());

// Parse JSON and URL-encoded request bodies
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Server-mode login/session (#107) and household-resolution coverage (#109).
// Entirely gated on Features.SERVER_MODE, which only the server entrypoint
// sets — the desktop build never sets it, so none of this router,
// middleware, or the /login screen exist on that path. This is the whole of
// the observable signal #107's issue asked for: a login screen reachable
// only in server mode, zero new auth UI on desktop.
//
// sessionAuth is mounted globally so it populates req.auth ahead of every
// route — it never rejects on its own (see its own doc), so this is safe to
// mount before routes that have nothing to do with households, including
// the backup/restore routes below and /login itself
// (which must stay reachable while logged out).
//
// householdContext, by contrast, DOES reject (401/400/404 — see its own
// doc), so it is applied per route group below rather than globally: mounting
// it ahead of static assets, /login, or /logout would 401 or shadow those
// before they get a chance to run their own logic. Every group that reads or
// writes actual household data is wrapped with it; the importer API is
// disabled in server mode until it has an authenticated household contract.
//
// The exempt routes are kept reachable purely by MOUNT ORDER — they are
// registered ahead of every householdContext-bearing mount that shares their
// prefix, so they match and respond before it runs. See the route-mounting
// block below for why no finer-grained scoping is available.
//
// On desktop (flag off) householdContext is never constructed, so every
// route below runs exactly as it did before this issue.
let householdContext: RequestHandler = (_req, _res, next) => next();

if (Features.SERVER_MODE) {
  const registry = HouseholdRegistry.open();
  const authService = new AuthService(registry);
  const sessionSecret = getSessionSecret();

  app.use(createSessionAuthMiddleware({ authService, secret: sessionSecret }));
  app.use(
    "/",
    createAuthRouter({ authService, secret: sessionSecret, registry }),
  );
  // First-run bootstrap (#204): only reachable while the registry has zero
  // households, so mounting it unconditionally here is safe — the router
  // itself 404s once setup has already happened.
  app.use("/", createSetupRouter({ registry, authService }));
  householdContext = createHouseholdContextMiddleware();

  console.log("✓ Server-mode login/session initialized");
  console.log("✓ Household-resolution middleware wired across app routes");
  if (registry.listHouseholds().length === 0) {
    console.log(
      "⚠ No households exist yet — visit /setup to create the first one.",
    );
  }
}

// Open sample household (#1026): every household-data mount below reads the sample while it is open.
// The switch itself takes only the household's own context, and is mounted first so the /api group never redirects it to the sample.
const ownHouseholdContext = householdContext;
householdContext = withSampleHousehold(ownHouseholdContext, sampleHouseholds);
app.use("/api/sample", ownHouseholdContext, createSampleHouseholdRouter());

// ─── Routes deliberately NOT behind householdContext ──────────────────────
//
// MOUNT ORDER IS LOAD-BEARING: these come first, ahead of every
// householdContext-bearing mount below.
//
// `app.use("/api", householdContext, router)` attaches householdContext to
// the whole `/api/*` prefix, not just to the paths `router` defines — Express
// runs each mounted middleware in registration order, before any inner route
// match happens. (Moving householdContext inside the router as
// `router.use(...)` does NOT help: a router's own `.use()` also fires for
// every request reaching that router's mount path, matched route or not.)
//
// So the only thing that keeps these routes reachable is being registered
// BEFORE anything that mounts householdContext at a prefix they share. They
// match and respond first, which ends the request; householdContext never
// runs for them. Moving either of these below the wrapped mounts would 401
// them in server mode ahead of their own logic.
//
// backup/restore, the Excel export on its page and the time zone: always the household's own data, never its sample.
app.use("/api", ownHouseholdContext, backupRoutes, workbookExportRoutes, timeZoneSettingsRoutes);

// importer: a localhost-only, token-authenticated machine API for the
// external importer runtime (its own router.use guard in importerApi.ts),
// not a browser session flow. householdContext resolves only the
// cookie-based req.auth.householdId that sessionAuth sets, so gating this
// would 401 every machine call before its own localhost/token check runs. It
// has no household-scoping story of its own yet in server mode; giving it
// one is a deliberate design decision, not this issue's wiring pass (#177).
if (Features.IMPORTER_API_ENABLED && !Features.SERVER_MODE) {
  app.use("/api/importer", importerApiRoutes);
}

// One householdContext mount for the group: one per router would build a container per mount on every /api request.
app.use("/api", householdContext);
app.use("/api", transactionRoutes);
app.use("/api", categoryRoutes);
// Ahead of accountRoutes, whose /accounts/:id would otherwise catch Credit View's /accounts/credit.
app.use("/api", creditSpendingRoutes);
app.use("/api", accountRoutes);
app.use("/api", ownedAssetRoutes);
app.use("/api", forecastRoutes);
app.use("/api", planImportRoutes);
app.use("/api", recurringProposalRoutes);
app.use("/api", savingsGoalRoutes);
app.use("/api", monthRoutes);
app.use("/api", statementBalanceRoutes);
app.use("/api", bankImportRoutes);
app.use("/api", importBatchRoutes);
app.use("/api", banksRoutes);
app.use("/api", liveConnectionsRoutes);
app.use("/api", setupHubRoutes);
app.use("/api", surpriseSettingsRoutes);
app.use("/api", categoryRulesRoutes);
app.use("/api", categoryBudgetRoutes);
app.use("/api", transactionRowRoutes);
app.use("/api", labelRoutes);
app.use("/api", labelReportRoutes);
app.use("/budget-rules", householdContext, budgetRulesRoutes);

// Built with no injected services, so each request resolves its own. On
// desktop that is the singleton container, exactly as before; in server mode
// it is the requesting household's container. Injecting at startup here would
// have pinned both routers to one database for the process's whole lifetime.
//
// /onboarding sits outside /api, so it takes householdContext explicitly.
app.use("/onboarding", householdContext, createOnboardingRouter());
// First run (#508): drop a CSV, see the ratio. Root-level like /onboarding, so it
// carries householdContext explicitly — the /api group mount above does not reach it.
app.use("/first-run", householdContext, createFirstRunRouter());

if (process.env.NODE_ENV === "e2e") {
  app.post(
    "/api/test-support/reset-onboarding",
    async (_req: Request, res: Response) => {
      try {
        await dbManager.runAsync(
          "DELETE FROM user_preferences WHERE preference_key IN (?, ?, ?)",
          [
            "onboarding_completed",
            "default_landing_page",
            PREF_ONBOARDING_GUIDE_DISMISSED,
          ],
        );
        res.status(204).send();
      } catch (error) {
        console.error("Error resetting onboarding state:", error);
        res.status(500).send("Error resetting onboarding state");
      }
    },
  );
}

// Days and the old /months link are root-level pages, mounted like years below.
app.use(["/days", "/months"], householdContext);
app.use(daysRoutes);

// Year's own paths sit at the root, so householdContext guards /years alone; at the root it would 401 /login and static assets.
app.use("/years", householdContext);
app.use(yearsRoutes);

// Mounted like years: /home needs householdContext here; the /api group mount covers its cards.
app.use("/home", householdContext);
app.use(createHomeRouter());

// Scenario pages and API
app.use("/api/scenarios", scenarioRoutes);

// Reconciliation and category-view pages; ahead of /data, which /api/reconciliation/:month shadows (#431).
app.use(reconciliationPageRoutes);

// Reconciliation API routes (for AJAX operations)
app.use("/api/reconciliation/data", reconciliationRoutes);
app.use("/api/transfers", transferRoutes);

// Cleanup function for graceful shutdown
async function cleanup() {
  console.log("Shutting down gracefully...");
  try {
    await DatabaseManager.closeAll();
  } catch (err) {
    console.error("Error during cleanup:", err);
  }
  process.exit(0);
}

// Register cleanup handlers
// Note: Don't use process.on("exit") as it's synchronous and can't handle async operations
process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);

// Register global error handler middleware (must be after all routes)
app.use(errorHandler);

// Start server and handle errors (deferred to end of file to use top-level await)

// Try ports 3000-3010 until we find an available one
function startServer(port: number) {
  return new Promise<number>((resolve, reject) => {
    const host = bindHost(process.env, Features.SERVER_MODE);
    const server = (host ? app.listen(port, host) : app.listen(port))
      .once("listening", () => {
        // PORT=0 asks the OS for a free port; test/e2e/fixtures.ts parses this line for it.
        const boundPort = (server.address() as AddressInfo).port;
        console.log(`Express server listening at http://localhost:${boundPort}`);
        serverPort = boundPort;
        resolve(boundPort);
      })
      .once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && port < MAX_PORT) {
          console.log(`Port ${port} in use, trying ${port + 1}...`);
          server.close();
          resolve(startServer(port + 1));
        } else {
          reject(err);
        }
      });
  });
}

// Export app and database manager for testing or external use
export { app, dbManager };

// Start the server when imported (e.g., by Electron), but not during tests
// Tests should set NODE_ENV=test to prevent automatic startup
export const serverReady: Promise<number> =
  process.env.NODE_ENV === "test"
    ? Promise.resolve(PORT)
    : startServer(PORT).catch((err) => {
        console.error("Failed to start server:", err);
        process.exit(1);
      });
