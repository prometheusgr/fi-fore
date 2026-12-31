import { test as base, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { spawn, ChildProcess } from "node:child_process";
import waitOn from "wait-on";
import { workerDbPathFor as isolatedDbPath, sampleDbPathFor } from "../helpers/e2eIsolation";

const LISTENING_LINE = /Express server listening at http:\/\/localhost:(\d+)/;
const WAIT_TIMEOUT_MS = 60_000;
// The server is ready in ~250 ms, so poll often enough not to add a full second per test.
const READY_POLL_MS = 100;
const DELETE_RETRIES = 5;
const DELETE_DELAY_MS = 100;

/**
 * Database Isolation Strategy:
 * - Every test gets its own server on this worker's database file
 * - Format: playwright_tests.run-{runId}.worker-{N}.sqlite, restored before each test
 * - Tests never touch the production transactions.sqlite database
 * - No test sees rows another test left in the worker's database
 * - DatabaseManager enforces this via TEST_DB_PATH checks
 */

async function deleteWithRetries(filePath: string): Promise<void> {
  if (!fs.existsSync(filePath)) return;
  for (let attempt = 0; attempt < DELETE_RETRIES; attempt += 1) {
    try {
      fs.unlinkSync(filePath);
      return;
    } catch (err) {
      if (attempt === DELETE_RETRIES - 1) {
        throw new Error(`Failed to delete ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, DELETE_DELAY_MS));
    }
  }
}

// playwright.config.ts sets the run id in the runner, so every worker of one run shares it.
function workerDbPathFor(workerIndex: number): string {
  const runId = process.env.FIFORE_E2E_RUN_ID ?? String(process.ppid);
  return isolatedDbPath(process.cwd(), runId, workerIndex);
}

function waitForBoundPort(serverProcess: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("E2E server did not report a listening port")),
      WAIT_TIMEOUT_MS,
    );
    const settle = () => {
      clearTimeout(timer);
      serverProcess.off("exit", onExit);
      serverProcess.off("error", onError);
      serverProcess.stdout!.off("data", findPort);
    };
    const onExit = (code: number | null) => {
      settle();
      reject(new Error(`E2E server exited (code ${code}) before listening`));
    };
    const onError = (err: Error) => {
      settle();
      reject(err);
    };
    let buffered = "";
    const findPort = (chunk: Buffer) => {
      buffered += chunk.toString();
      const match = LISTENING_LINE.exec(buffered);
      if (match) {
        settle();
        resolve(Number(match[1]));
      }
    };
    serverProcess.stdout!.on("data", (chunk: Buffer) => process.stdout.write(chunk));
    serverProcess.stdout!.on("data", findPort);
    serverProcess.once("exit", onExit);
    serverProcess.once("error", onError);
  });
}

// `.killed` only says a signal was sent, so wait for the exit before escalating.
async function stopServer(serverProcess: ChildProcess): Promise<void> {
  if (serverProcess.exitCode !== null) return;
  const exited = new Promise((resolve) => serverProcess.once("exit", resolve));
  serverProcess.kill("SIGTERM");
  const timeout = new Promise((resolve) => setTimeout(resolve, 2000, "timeout"));
  if ((await Promise.race([exited, timeout])) === "timeout") {
    serverProcess.kill("SIGKILL");
    await exited;
  }
}

// The sample household sits beside the database; a test must not inherit the last one's edits (#2688).
async function deleteDatabaseFiles(dbPath: string): Promise<void> {
  for (const base of [dbPath, sampleDbPathFor(dbPath)]) {
    for (const suffix of ["", "-wal", "-shm"]) {
      await deleteWithRetries(`${base}${suffix}`);
    }
  }
}

// A fresh, empty database: the snapshot when there is one, nothing when there isn't.
async function restoreDatabase(testDbPath: string): Promise<void> {
  const snapshotPath = path.join(
    process.cwd(),
    "test",
    "fixtures",
    "playwright_tests.sqlite",
  );
  await deleteDatabaseFiles(testDbPath);
  if (fs.existsSync(snapshotPath)) {
    fs.copyFileSync(snapshotPath, testDbPath);
  }
}

async function startServer(
  testDbPath: string,
): Promise<{ serverProcess: ChildProcess; baseURL: string }> {
  const distServerPath = path.join(process.cwd(), "dist", "server-standalone.js");

  if (!fs.existsSync(distServerPath)) {
    throw new Error(
      "Missing dist/server-standalone.js. Run npm run build before tests.",
    );
  }

  fs.mkdirSync(path.dirname(testDbPath), { recursive: true });

  const serverProcess = spawn("node", [distServerPath], {
    env: {
      ...process.env,
      NODE_ENV: "e2e",
      PORT: "0",
      TEST_DB_PATH: testDbPath,
      HOST: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });

  try {
    // PORT=0 lets the OS pick a free port, so suites in other worktrees never collide; use the port the server reports.
    const boundPort = await waitForBoundPort(serverProcess);
    const baseURL = `http://127.0.0.1:${boundPort}`;

    await waitOn({
      resources: [`${baseURL}/days`],
      timeout: WAIT_TIMEOUT_MS,
      interval: READY_POLL_MS,
    });

    return { serverProcess, baseURL };
  } catch (err) {
    await stopServer(serverProcess);
    throw err;
  }
}

type Fixtures = {
  /** This test's server on a freshly restored database. */
  startedServer: { baseURL: string; dbPath: string };
  workerBaseURL: string;
  /** This worker's database file, for seeding rows no API can create (e.g. legacy data). */
  workerDbPath: string;
  workerServerCleanup: void;
};

// Each worker process has one server at a time; the next test replaces it.
let currentServer: ChildProcess | null = null;

async function stopCurrentServer(dbPath: string): Promise<void> {
  if (!currentServer) return;
  const serverProcess = currentServer;
  currentServer = null;
  await stopServer(serverProcess);
  await deleteDatabaseFiles(dbPath);
}

export const test = base.extend<Fixtures, Record<string, never>>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the destructured fixtures argument even when empty
  startedServer: async ({}, use, testInfo) => {
    const dbPath = workerDbPathFor(testInfo.workerIndex);
    await stopCurrentServer(dbPath);
    await restoreDatabase(dbPath);
    const { serverProcess, baseURL } = await startServer(dbPath);
    currentServer = serverProcess;

    await use({ baseURL, dbPath });
  },
  workerBaseURL: async ({ startedServer }, use) => {
    await use(startedServer.baseURL);
  },
  workerDbPath: async ({ startedServer }, use) => {
    await use(startedServer.dbPath);
  },
  workerServerCleanup: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the destructured fixtures argument even when empty
    async ({}, use, workerInfo) => {
      await use();
      await stopCurrentServer(workerDbPathFor(workerInfo.workerIndex));
    },
    { scope: "worker", auto: true },
  ],
  context: async ({ browser, workerBaseURL }, use) => {
    const context = await browser.newContext({ baseURL: workerBaseURL });
    await use(context);
    await context.close();
  },
});

export { expect };
