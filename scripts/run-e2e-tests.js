#!/usr/bin/env node

/**
 * Test runner wrapper for Playwright E2E tests
 * Ensures clean exit after test completion by forcing process termination
 */

const { spawn } = require("child_process");

// Collect all non-flag arguments for playwright
const args = process.argv.slice(2);

// Use shell:true on Windows for proper npx resolution
const isWindows = process.platform === "win32";

// Spawn playwright with proper shell handling for Windows
const playwrightTest = spawn("npx", ["playwright", "test", ...args], {
  cwd: process.cwd(),
  stdio: "inherit",
  shell: isWindows, // Only use shell on Windows
  env: {
    ...process.env,
    PLAYWRIGHT_HTML_OPEN: process.env.PLAYWRIGHT_HTML_OPEN || "never",
  },
});

let exitTimeout;
let childExited = false;

// Record child exit, but wait for close before exiting this wrapper.
playwrightTest.on("exit", () => {
  childExited = true;
});

// Close fires after stdio streams have fully drained, which is the safe point
// to terminate this wrapper without hanging behind inherited pipes.
playwrightTest.on("close", (code, signal) => {
  clearTimeout(exitTimeout);
  const resolvedCode = typeof code === "number" ? code : signal ? 1 : 0;
  console.log(
    `\n✓ Playwright tests completed with exit code: ${resolvedCode}`
  );
  process.exit(resolvedCode);
});

// Fallback in case the child exits but never closes cleanly.
exitTimeout = setInterval(() => {
  if (childExited) {
    console.error("Playwright child exited without closing cleanly; forcing wrapper exit.");
    process.exit(1);
  }
}, 5000);

// Handle errors
playwrightTest.on("error", (err) => {
  clearTimeout(exitTimeout);
  console.error("Error spawning playwright:", err.message);
  process.exit(1);
});

// Handle termination signals - kill playwright and exit
const killPlaywright = () => {
  clearInterval(exitTimeout);
  console.log("Terminating test runner...");
  playwrightTest.kill("SIGKILL");
  setTimeout(() => {
    process.exit(130); // SIGINT exit code
  }, 1000);
};

process.on("SIGINT", killPlaywright);
process.on("SIGTERM", killPlaywright);
