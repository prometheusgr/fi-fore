const sinon = require("sinon");
const { expect } = require("chai");
const { syncIfStale, showWindowOnReady } = require("../dist/electron/launchSync");

/** A sync service whose isConnected/sync are stubs. */
function fakeSync({ connected = true, connectedThrows = false } = {}) {
  return {
    isConnected: connectedThrows
      ? sinon.stub().rejects(new Error("token store unavailable: https://user:secret@bridge"))
      : sinon.stub().resolves(connected),
    sync: sinon.stub().resolves({ accounts: [] }),
  };
}

function fakeWindow() {
  const listeners = {};
  return {
    isDestroyed: () => false,
    show: sinon.stub(),
    once: (event, handler) => {
      listeners[event] = handler;
    },
    emit: (event) => listeners[event](),
  };
}

const quietLogger = () => ({ error: sinon.stub() });

describe("launch sync (#745)", () => {
  afterEach(() => {
    sinon.restore();
  });

  it("does not sync when no SimpleFIN token is saved", async () => {
    const service = fakeSync({ connected: false });

    await syncIfStale(service, quietLogger());

    sinon.assert.notCalled(service.sync);
  });

  it("asks the service to sync when the data may be stale; the window itself lives in the service", async () => {
    const service = fakeSync();
    service.sync.resolves({ accounts: [], skipped: { lastSyncedAt: "2026-10-21 10:00:00" } });

    await syncIfStale(service, quietLogger());

    // Inside the window the service returns `skipped` and makes no request; the launcher must not retry.
    sinon.assert.calledOnce(service.sync);
  });

  it("syncs exactly once when the data is older than the window", async () => {
    const service = fakeSync();

    await syncIfStale(service, quietLogger());

    sinon.assert.calledOnce(service.sync);
  });

  it("logs that SimpleFIN sent warnings, by count only, since nobody sees the launch sync's summary (#2440)", async () => {
    const service = fakeSync();
    service.sync.resolves({ accounts: [], warnings: ["Too many requests for https://user:secret@bridge"] });
    const logger = { error: sinon.stub(), warn: sinon.stub() };

    await syncIfStale(service, logger);

    sinon.assert.calledOnceWithExactly(logger.warn, "Launch sync: SimpleFIN sent 1 warning.");
    sinon.assert.notCalled(logger.error);
  });

  it("logs no warning when SimpleFIN sent none", async () => {
    const service = fakeSync();
    const logger = { error: sinon.stub(), warn: sinon.stub() };

    await syncIfStale(service, logger);

    sinon.assert.notCalled(logger.warn);
  });

  it("logs a failure by name only, never the message that may quote the Access URL", async () => {
    const service = fakeSync();
    const secret = "https://user:secret@bridge.example/access";
    service.sync.rejects(Object.assign(new Error(`failed for ${secret}`), { name: "FetchError" }));
    const logger = quietLogger();

    await syncIfStale(service, logger);

    sinon.assert.calledWith(logger.error, "Launch sync failed:", "FetchError");
    expect(JSON.stringify(logger.error.firstCall.args)).to.not.include("secret");
  });

  it("logs a non-Error rejection by its type, not its content", async () => {
    const service = fakeSync();
    // A plain object rejection: typeof is all the launcher may trust.
    service.sync.rejects({ accessUrl: "https://user:secret@bridge.example/access" });
    const logger = quietLogger();

    await syncIfStale(service, logger);

    sinon.assert.calledWith(logger.error, "Launch sync failed:");
    expect(JSON.stringify(logger.error.firstCall.args)).to.not.include("secret");
  });

  it("logs a connection check that throws, and never calls sync", async () => {
    const service = fakeSync({ connectedThrows: true });
    const logger = quietLogger();

    await syncIfStale(service, logger);

    sinon.assert.notCalled(service.sync);
    expect(JSON.stringify(logger.error.firstCall.args)).to.not.include("secret");
  });

  it("runs on every call: the service's own 24h gate is what spares the request budget", async () => {
    const service = fakeSync();

    await syncIfStale(service, quietLogger());
    await syncIfStale(service, quietLogger());

    sinon.assert.calledTwice(service.sync);
  });

  it("tells the window once the sync settles, so the sidebar reloads (#2370)", async () => {
    const service = fakeSync();
    const onSettled = sinon.stub();

    await syncIfStale(service, quietLogger(), onSettled);

    sinon.assert.calledOnce(onSettled);
    expect(onSettled.calledAfter(service.sync)).to.equal(true);
  });

  it("tells the window when the sync failed too, so the box shows the failure", async () => {
    const service = fakeSync();
    service.sync.rejects(new Error("boom"));
    const onSettled = sinon.stub();

    await syncIfStale(service, quietLogger(), onSettled);

    sinon.assert.calledOnce(onSettled);
  });

  it("stays silent when nothing synced: no SimpleFIN link", async () => {
    const onSettled = sinon.stub();

    await syncIfStale(fakeSync({ connected: false }), quietLogger(), onSettled);

    sinon.assert.notCalled(onSettled);
  });

  it("a notifier that throws is logged and never rejects the launch", async () => {
    const logger = quietLogger();
    const onSettled = sinon.stub().throws(new Error("Object has been destroyed"));

    await syncIfStale(fakeSync(), logger, onSettled);

    sinon.assert.calledOnce(logger.error);
  });

  it("syncs the replacement window, so its Days strip still resets", async () => {
    // createWindow() runs more than once per start: a recovery swap or showInMainWindow recreates it.
    const service = fakeSync();
    const first = fakeWindow();
    showWindowOnReady(first, () => void syncIfStale(service, quietLogger()));
    first.emit("ready-to-show");
    await Promise.resolve();

    const second = fakeWindow();
    showWindowOnReady(second, () => void syncIfStale(service, quietLogger()));
    second.emit("ready-to-show");
    await Promise.resolve();

    sinon.assert.calledOnce(second.show);
    sinon.assert.calledTwice(service.sync);
  });
});
