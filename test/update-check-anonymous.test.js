const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { expect } = require("chai");
const { NsisUpdater } = require("electron-updater");
const { HttpExecutor } = require("builder-util-runtime");
const { makeInstallAnonymous, UPDATER_ID_FILE } = require("../dist/electron/updateIdentity");

const FEED = "version: 9.9.9\nfiles:\n  - url: fi-fore-Setup-9.9.9.exe\n    sha512: AAAA\n    size: 1\npath: fi-fore-Setup-9.9.9.exe\nsha512: AAAA\nreleaseDate: '2026-01-01T00:00:00.000Z'\n";

class NodeExecutor extends HttpExecutor {
  createRequest(options, callback) {
    const request = http.request(options, callback);
    return request;
  }
}

function fakeApp(userDataPath) {
  return {
    version: "1.0.0",
    name: "fi-fore",
    isPackaged: true,
    appUpdateConfigPath: path.join(userDataPath, "app-update.yml"),
    userDataPath,
    baseCachePath: userDataPath,
    whenReady: () => Promise.resolve(),
    relaunch() {},
    quit() {},
    onQuit() {},
  };
}

async function captureCheck(userDataPath, port) {
  const updater = new NsisUpdater(undefined, fakeApp(userDataPath));
  updater.autoDownload = false;
  updater.httpExecutor = new NodeExecutor();
  updater.setFeedURL({ provider: "generic", url: `http://127.0.0.1:${port}/releases/` });
  makeInstallAnonymous(updater, userDataPath);
  await updater.checkForUpdates();
}

describe("makeInstallAnonymous", () => {
  it("refuses an updater without the internals it patches", () => {
    expect(() => makeInstallAnonymous({}, os.tmpdir())).to.throw(/staging-id internals/);
  });
});

describe("Update check carries nothing that identifies the install", () => {
  let server;
  let port;
  let seen;
  const dirs = [];

  before(async () => {
    server = http.createServer((req, res) => {
      seen.push({ url: req.url, headers: { ...req.headers } });
      res.setHeader("content-type", "text/yaml");
      res.end(FEED);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    seen = [];
  });

  function freshUserData() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fifore-updater-"));
    dirs.push(dir);
    return dir;
  }

  it("sends the same request from two fresh installs, with no staging id header", async () => {
    await captureCheck(freshUserData(), port);
    await captureCheck(freshUserData(), port);
    expect(seen).to.have.length(2);
    const [a, b] = seen;
    expect(a.headers).to.not.have.property("x-user-staging-id");
    expect(a.headers).to.deep.equal({ ...b.headers, host: a.headers.host });
    expect(a.url.replace(/noCache=[^&]*/, "")).to.equal(b.url.replace(/noCache=[^&]*/, ""));
  });

  it("holds no header or query beyond the generic ones", async () => {
    await captureCheck(freshUserData(), port);
    const [request] = seen;
    const allowed = new Set(["host", "connection", "user-agent", "accept", "accept-encoding", "cache-control"]);
    const extra = Object.keys(request.headers).filter((name) => !allowed.has(name));
    expect(extra).to.deep.equal([]);
    expect(request.headers["user-agent"], "electron-updater's fixed agent: no app version, OS or id").to.equal("electron-builder");
    expect(request.url).to.match(/^\/releases\/latest(-linux|-mac)?\.yml\?noCache=[0-9a-v]+$/);
  });

  it("never writes .updaterId and removes one left by an older version", async () => {
    const dir = freshUserData();
    const oldId = "6fa1c2d4-1111-5222-8333-444455556666";
    fs.writeFileSync(path.join(dir, UPDATER_ID_FILE), oldId);
    await captureCheck(dir, port);
    expect(fs.existsSync(path.join(dir, UPDATER_ID_FILE))).to.equal(false);
    expect(JSON.stringify(seen)).to.not.include(oldId);
  });
});
