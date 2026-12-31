const { expect } = require("chai");
const { guardSession, guardEverySession } = require("../dist/electron/sessionGuard");

function fakeSession() {
  const s = {
    listener: null,
    spellcheck: [],
    webRequest: { onBeforeRequest: (listener) => (s.listener = listener) },
    setSpellCheckerEnabled: (enabled) => s.spellcheck.push(enabled),
  };
  return s;
}

/** Fires onBeforeRequest the way Electron does; resolves with the callback's response. */
function request(session, url) {
  let response;
  session.listener({ url }, (r) => (response = r));
  return response;
}

function options(overrides = {}) {
  const logged = [];
  return { logged, opts: { isExempt: () => false, log: (m) => logged.push(m), platform: "win32", ...overrides } };
}

describe("guardSession: Chromium requests follow What leaves this machine", () => {
  it("lets a listed host and the app's own server through", () => {
    const s = fakeSession();
    const { logged, opts } = options();
    guardSession(s, opts);
    expect(request(s, "https://fi-fore.com/releases/latest.yml")).to.deep.equal({ cancel: false });
    expect(request(s, "http://127.0.0.1:3000/")).to.deep.equal({ cancel: false });
    expect(logged).to.deep.equal([]);
  });

  it("cancels an unlisted host and logs it without path or query", () => {
    const s = fakeSession();
    const { logged, opts } = options();
    guardSession(s, opts);
    expect(request(s, "https://redirector.gvt1.com/edgedl/chrome/dict/en-us.bdic?id=1")).to.deep.equal({ cancel: true });
    expect(logged).to.deep.equal(["Blocked a request to redirector.gvt1.com: not on What leaves this machine"]);
  });

  it("cancels a redirect hop that leaves the list", () => {
    const s = fakeSession();
    const { opts } = options();
    guardSession(s, opts);
    expect(request(s, "https://github.com/prometheusgr/fi-fore/releases/download/v1/a.exe")).to.deep.equal({ cancel: false });
    expect(request(s, "https://objects.example-cdn.net/a.exe")).to.deep.equal({ cancel: true });
  });

  it("leaves the bank browser's session alone: it is the bank's own site", () => {
    const s = fakeSession();
    const { logged, opts } = options({ isExempt: (session) => session === s });
    guardSession(s, opts);
    expect(request(s, "https://www.mybank.example/login")).to.deep.equal({ cancel: false });
    expect(logged).to.deep.equal([]);
  });

  it("turns the spellchecker off on Linux, where it would download dictionaries", () => {
    const linux = fakeSession();
    guardSession(linux, options({ platform: "linux" }).opts);
    expect(linux.spellcheck).to.deep.equal([false]);

    const bank = fakeSession();
    guardSession(bank, options({ platform: "linux", isExempt: () => true }).opts);
    expect(bank.spellcheck).to.deep.equal([false]);
  });

  it("keeps the OS spellchecker on Windows and macOS, which downloads nothing", () => {
    for (const platform of ["win32", "darwin"]) {
      const s = fakeSession();
      guardSession(s, options({ platform }).opts);
      expect(s.spellcheck, platform).to.deep.equal([]);
    }
  });
});

describe("guardEverySession", () => {
  it("guards each session the app creates, the update check's partition included", () => {
    const app = { listener: null, on: (event, listener) => event === "session-created" && (app.listener = listener) };
    const { opts } = options();
    guardEverySession(app, opts);
    const updaterSession = fakeSession();
    app.listener(updaterSession);
    expect(request(updaterSession, "https://unlisted.example.org/latest.yml")).to.deep.equal({ cancel: true });
  });
});
