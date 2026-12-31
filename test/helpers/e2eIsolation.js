const path = require("node:path");

// Run id keeps two suites in one worktree off each other's database files.
function workerDbPathFor(cwd, runId, workerIndex) {
  return path.join(cwd, "data", `playwright_tests.run-${runId}.worker-${workerIndex}.sqlite`);
}

// DatabaseManager keeps the sample household in this sibling file, which outlives the worker's own database (#2688).
function sampleDbPathFor(dbPath) {
  const { dir, name, ext } = path.parse(dbPath);
  return path.join(dir, `${name}.sample${ext || ".sqlite"}`);
}

const LISTENING = /Express server listening at http:\/\/localhost:(\d+)/;

// Stdout accumulates, so the line matches again on every later chunk; settle once.
// A child that errors or exits before the line reports through onFailure, not a mocha timeout.
function onListeningPort(child, callback, onFailure = () => {}) {
  let out = "";
  let settled = false;
  const settle = (fn) => {
    if (settled) return;
    settled = true;
    child.stdout.off("data", onData);
    child.off("error", onError);
    child.off("exit", onExit);
    fn();
  };
  const onData = (chunk) => {
    out += chunk.toString();
    const m = LISTENING.exec(out);
    if (m) settle(() => callback(Number(m[1])));
  };
  const onError = (err) => settle(() => onFailure(err));
  const onExit = (code, signal) =>
    settle(() => onFailure(new Error(`child exited (code ${code}, signal ${signal}) before listening`)));
  child.stdout.on("data", onData);
  child.on("error", onError);
  child.on("exit", onExit);
}

module.exports = { workerDbPathFor, sampleDbPathFor, onListeningPort };
