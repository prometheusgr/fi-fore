const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const backupRoutes = require("../dist/routes/backup").default;
const { errorHandler } = require("../dist/middleware/errorHandler");
const {
  createHouseholdContextMiddleware,
} = require("../dist/middleware/householdContext");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");

/**
 * Server mode uses HTTP downloads/uploads, while desktop mode keeps using
 * Electron's native file dialogs.
 */
describe("backup routes are desktop-only", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `backup-desktop-${process.pid}-${Date.now()}`
  );
  let previousTestDbPath;

  before(async () => {
    fs.mkdirSync(path.join(sandbox, "households", "alpha"), {
      recursive: true,
    });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");
    await DatabaseManager.getInstance().waitUntilReady();
    // The desktop app resolves services from the process container, as server.ts sets it up.
    ServiceContainer.getInstance().clearAll();
    ServiceContainer.getInstance().initialize(DatabaseManager.getInstance());
  });

  after(async () => {
    ServiceContainer.getInstance().clearAll();
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  /** Mounts the backup routes with household context attached, as server mode would. */
  function serverModeApp() {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = { householdId: "alpha" };
      next();
    });
    app.use(createHouseholdContextMiddleware());
    app.use("/api", backupRoutes);
    app.use(errorHandler);
    return app;
  }

  /** Mounts the backup routes with no household context, as the desktop does. */
  function desktopApp() {
    const app = express();
    app.use(express.json());
    app.use("/api", backupRoutes);
    app.use(errorHandler);
    return app;
  }

  async function call(app, method, urlPath, body) {
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    try {
      const res = await fetch(
        `http://127.0.0.1:${server.address().port}${urlPath}`,
        {
          method,
          headers: { "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        }
      );
      const text = await res.text();
      return { status: res.status, text };
    } finally {
      server.close();
    }
  }

  it("serves server backup status without leaking the singleton's path", async () => {
    const { status, text } = await call(serverModeApp(), "GET", "/api/backup/status");

    expect(status).to.equal(200);
    expect(JSON.parse(text)).to.not.have.property("dbPath");
    expect(text).to.not.include("desktop.sqlite");
  });

  it("downloads a backup in server mode", async () => {
    const app = serverModeApp();
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));

    try {
      const res = await fetch(
        `http://127.0.0.1:${server.address().port}/api/backup/download`,
        { method: "GET" },
      );
      expect(res.status).to.equal(200);
      expect(res.headers.get("content-disposition")).to.match(/attachment/);
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 15).toString()).to.equal(
        "SQLite format 3",
      );
    } finally {
      server.close();
    }
  });

  it("requires an uploaded file to restore in server mode", async () => {
    const { status } = await call(serverModeApp(), "POST", "/api/restore", {});

    expect(status).to.equal(400);
  });

  it("hides the internal error text when backup status fails (#2634)", async () => {
    const original = DatabaseManager.prototype.getStats;
    DatabaseManager.prototype.getStats = async () => { throw new Error("SQLITE_IOERR at C:/data/fi-fore.db"); };
    try {
      const { status, text } = await call(desktopApp(), "GET", "/api/backup/status");
      expect(status).to.equal(500);
      expect(text).not.to.include("SQLITE_IOERR");
    } finally {
      DatabaseManager.prototype.getStats = original;
    }
  });

  it("still serves backup status on the desktop path", async () => {
    const { status, text } = await call(desktopApp(), "GET", "/api/backup/status");

    expect(status).to.equal(200);
    expect(JSON.parse(text)).to.have.property("schemaVersion");
  });
});
