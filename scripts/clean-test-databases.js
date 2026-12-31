/**
 * Cleanup script to remove leftover test database files
 * Run this before tests to ensure clean state
 */

const fs = require("fs");
const path = require("path");

const repoRoot = path.join(__dirname, "..");

// test/data: test-*.sqlite, test-*.sqlite.wal, test_*.sqlite
function isTestDataFile(name) {
  return (name.startsWith("test-") || name.startsWith("test_")) &&
    (name.endsWith(".sqlite") || name.endsWith(".wal"));
}

function cleanDirectory(dir, isTestFile) {
  if (!fs.existsSync(dir)) {
    console.log(`${path.relative(repoRoot, dir)} does not exist, nothing to clean`);
    return 0;
  }

  let filesRemoved = 0;
  let errors = 0;
  for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !isTestFile(file.name)) continue;
    try {
      fs.unlinkSync(path.join(dir, file.name));
      filesRemoved++;
      console.log(`Removed: ${file.name}`);
    } catch (err) {
      console.error(`Failed to remove ${file.name}:`, err.message);
      errors++;
    }
  }
  if (errors > 0) {
    console.log(`${errors} files could not be removed (may be in use)`);
  }
  return filesRemoved;
}

// data/: only the per-worker files a crashed Playwright run leaves behind
// (test/helpers/e2eIsolation.js), plus SQLite's WAL/SHM/journal siblings.
// The owner's database and playwright_tests.sqlite (the e2e snapshot) never match.
const PLAYWRIGHT_RUN_DB = /^playwright_tests\.run-[A-Za-z0-9_-]+\.worker-\d+\.sqlite(-wal|-shm|-journal)?$/;

function isPlaywrightRunFile(name) {
  return PLAYWRIGHT_RUN_DB.test(name);
}

function cleanTestDatabases(root = repoRoot) {
  console.log("Cleaning up test databases...");
  const removed =
    cleanDirectory(path.join(root, "test", "data"), isTestDataFile) +
    cleanDirectory(path.join(root, "data"), isPlaywrightRunFile);
  console.log(`\nCleanup complete: ${removed} files removed`);
  return removed;
}

module.exports = { cleanTestDatabases };

if (require.main === module) {
  try {
    cleanTestDatabases();
  } catch (err) {
    console.error("Error cleaning test databases:", err);
    process.exit(1);
  }
}
