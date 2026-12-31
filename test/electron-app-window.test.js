const assert = require("node:assert");
const sinon = require("sinon");
const { loadAppWindow, appUrl } = require("../dist/electron/appWindow");

function fakeWindow() {
  const listeners = {};
  return {
    loadURL: sinon.stub().resolves(),
    webContents: {
      on: (event, handler) => {
        listeners[event] = handler;
      },
    },
    emit: (event, ...args) => listeners[event](...args),
  };
}

describe("Electron app window loading", () => {
  afterEach(() => {
    sinon.restore();
  });

  it("loads the port the server actually bound, not the default", async () => {
    const win = fakeWindow();

    await loadAppWindow(win, Promise.resolve(3001));

    sinon.assert.calledOnceWithExactly(win.loadURL, "http://127.0.0.1:3001");
  });

  it("loads the IPv4 address the server bound, so an app on [::]:port cannot answer instead", async () => {
    const win = fakeWindow();

    await loadAppWindow(win, Promise.resolve(3000));

    sinon.assert.calledOnceWithExactly(win.loadURL, "http://127.0.0.1:3000");
  });

  it("builds in-app URLs on the bound address", () => {
    assert.strictEqual(appUrl(3002, "/import?window=1"), "http://127.0.0.1:3002/import?window=1");
  });

  it("retries a refused connection on the bound port", async () => {
    const clock = sinon.useFakeTimers();
    const win = fakeWindow();
    await loadAppWindow(win, Promise.resolve(3004));

    win.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED");
    clock.tick(1000);

    sinon.assert.calledTwice(win.loadURL);
    sinon.assert.alwaysCalledWithExactly(win.loadURL, "http://127.0.0.1:3004");
  });
});
