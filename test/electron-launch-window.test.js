const sinon = require("sinon");
const { expect } = require("chai");
const { showWindowOnReady, syncIfStale } = require("../dist/electron/launchSync");

const silentLogger = () => ({ error: () => undefined });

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

describe("window shows before the launch sync finishes (#745)", () => {
  afterEach(() => {
    sinon.restore();
  });

  it("shows the window immediately while a slow sync is still in flight", () => {
    const win = fakeWindow();
    const startSync = sinon.stub().returns(new Promise(() => undefined));

    showWindowOnReady(win, startSync);
    win.emit("ready-to-show");

    sinon.assert.calledOnce(win.show);
    sinon.assert.calledOnce(startSync);
    // Shown first, so the sync can never sit in front of the window.
    sinon.assert.callOrder(win.show, startSync);
  });

  it("starts the sync only once, even if ready-to-show fires again", async () => {
    const win = fakeWindow();
    const startSync = sinon.stub();

    showWindowOnReady(win, startSync);
    win.emit("ready-to-show");
    win.emit("ready-to-show");

    sinon.assert.calledOnce(startSync);
    sinon.assert.calledOnce(win.show);
  });

  it("shows the window even when starting the sync throws", () => {
    const win = fakeWindow();
    const startSync = sinon.stub().throws(new Error("container not ready"));

    showWindowOnReady(win, startSync);
    expect(() => win.emit("ready-to-show")).to.not.throw();
    sinon.assert.calledOnce(win.show);
  });

  it("does not show or sync a window that was destroyed meanwhile", () => {
    const win = fakeWindow();
    const startSync = sinon.stub();
    win.isDestroyed = () => true;

    showWindowOnReady(win, startSync);
    win.emit("ready-to-show");

    sinon.assert.notCalled(win.show);
  });

  it("still shows the window when the sync service cannot be resolved", () => {
    // What main.ts does at launch: no request, so the container singleton is the only seam,
    // and an uninitialized container throws from inside the callback.
    const win = fakeWindow();
    const container = { get: sinon.stub().throws(new Error('Service "simpleFinSyncService" not registered')) };
    const startSync = () => void syncIfStale(container.get("simpleFinSyncService"), silentLogger());

    showWindowOnReady(win, startSync);
    expect(() => win.emit("ready-to-show")).to.not.throw();
    sinon.assert.calledOnce(win.show);
    sinon.assert.calledOnce(container.get);
  });
});
