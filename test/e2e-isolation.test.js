const { expect } = require("chai");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { workerDbPathFor, sampleDbPathFor, onListeningPort } = require("./helpers/e2eIsolation");

describe("e2e run isolation (#1876)", () => {
  let standalone;
  afterEach(() => {
    if (standalone) standalone.kill();
    standalone = undefined;
  });

  it("gives two runs in one worktree different database files", () => {
    const a = workerDbPathFor("/repo", "100", 0);
    const b = workerDbPathFor("/repo", "200", 0);
    expect(a).to.not.equal(b);
  });

  it("gives each worker of a run its own database file", () => {
    expect(workerDbPathFor("/repo", "100", 0)).to.not.equal(
      workerDbPathFor("/repo", "100", 1),
    );
  });

  it("keeps the database under the worktree data directory", () => {
    const p = workerDbPathFor("/repo", "100", 3);
    expect(path.dirname(p)).to.equal(path.join("/repo", "data"));
  });

  it("names the sample household file beside the worker database, as the server does (#2688)", () => {
    const p = workerDbPathFor("/repo", "100", 2);
    expect(sampleDbPathFor(p)).to.equal(p.replace(/\.sqlite$/, ".sample.sqlite"));
  });

  it("calls back once when the listening line arrives in two chunks", () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
    const ports = [];
    onListeningPort(child, (port) => ports.push(port));
    const line = "Express server listening at http://localhost:4567\n";
    child.stdout.emit("data", Buffer.from(line));
    child.stdout.emit("data", Buffer.from("later output\n"));
    expect(ports).to.deep.equal([4567]);
  });

  it("fails fast when the child exits before printing the listening line (#2297)", function (done) {
    this.timeout(5000);
    const child = spawn("node", ["-e", "process.exit(1)"], { stdio: ["ignore", "pipe", "inherit"] });
    onListeningPort(
      child,
      () => done(new Error("reported a port")),
      (err) => {
        expect(err.message).to.match(/exited/);
        done();
      },
    );
  });

  it("fails fast when the child cannot be spawned (#2297)", function (done) {
    this.timeout(5000);
    const child = spawn("fi-fore-no-such-binary", [], { stdio: ["ignore", "pipe", "inherit"] });
    onListeningPort(
      child,
      () => done(new Error("reported a port")),
      (err) => {
        expect(err.code).to.equal("ENOENT");
        done();
      },
    );
  });

  it("standalone server on PORT=0 reports the port the OS assigned", function (done) {
    this.timeout(30000);
    const dbPath = path.join(__dirname, "data", `test-e2e-isolation-${process.pid}.sqlite`);
    const child = spawn("node", [path.join(__dirname, "..", "dist", "server-standalone.js")], {
      env: { ...process.env, NODE_ENV: "e2e", PORT: "0", HOST: "127.0.0.1", TEST_DB_PATH: dbPath },
      stdio: ["ignore", "pipe", "inherit"],
    });
    standalone = child;
    onListeningPort(
      child,
      (port) => {
        try {
          expect(port).to.be.greaterThan(0);
          done();
        } catch (e) {
          done(e);
        }
      },
      done,
    );
  });
});
