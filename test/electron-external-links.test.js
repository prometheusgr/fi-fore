const { expect } = require("chai");
const { guardAppWindows } = require("../dist/electron/externalLinks");
const { REQUEST_ADDRESS } = require("../dist/models/RequestContact");
const { MAIL_DRAFT_MAX_LENGTH } = require("../dist/utils/mailDraft");
const { buildRequestMailto } = require("../dist/utils/requestMailto");

function fakeContents(type = "window", currentUrl = "http://localhost:3000/api/live-connections") {
  const contents = {
    handler: null,
    getType: () => type,
    getURL: () => currentUrl,
    setWindowOpenHandler: (h) => (contents.handler = h),
    listeners: {},
    on: (event, listener) => (contents.listeners[event] = listener),
  };
  return contents;
}

/** Fires a navigation event the way Electron does; true when the guard blocked it. */
function navigate(contents, event, url) {
  let prevented = false;
  contents.listeners[event]?.({ url, preventDefault: () => (prevented = true) });
  return prevented;
}

/** An app whose web-contents-created listener the test fires by hand. */
function fakeApp() {
  const app = { listener: null, on: (event, listener) => event === "web-contents-created" && (app.listener = listener) };
  return app;
}

function guarded(contents, openExternal) {
  const app = fakeApp();
  guardAppWindows(app, openExternal);
  app.listener({}, contents);
  return contents;
}

describe("guardAppWindows", function () {
  it("sends an https link off the app to the system browser and opens no window", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    expect(contents.handler({ url: "https://bridge.simplefin.org/" })).to.deep.equal({ action: "deny" });
    expect(opened).to.deep.equal(["https://bridge.simplefin.org/"]);
  });

  it("opens a home's Zillow lookup link in the system browser (#2693)", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));
    const links = ["https://www.zillow.com/homes/12-Elm-St-%234_rb/"];

    for (const url of links) expect(contents.handler({ url })).to.deep.equal({ action: "deny" });
    expect(opened).to.deep.equal(links);
  });

  it("opens a car's KBB and Edmunds lookup links in the system browser (#2694)", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));
    const links = ["https://www.kbb.com/honda/civic/2019/", "https://www.edmunds.com/honda/civic/2019/"];

    for (const url of links) expect(contents.handler({ url })).to.deep.equal({ action: "deny" });
    expect(opened).to.deep.equal(links);
  });

  it("keeps the app's own pages in an app window", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    expect(contents.handler({ url: "http://localhost:3000/scenarios/4" })).to.deep.equal({ action: "allow" });
    expect(opened).to.deep.equal([]);
  });

  it("guards every app window it is told about, the Import window and child windows included", function () {
    const opened = [];
    const app = fakeApp();
    guardAppWindows(app, async (url) => opened.push(url));
    const windows = [fakeContents(), fakeContents("window", "http://localhost:3000/scenarios/4")];
    for (const contents of windows) app.listener({}, contents);

    for (const contents of windows) {
      expect(contents.handler({ url: "https://evil.example/" })).to.deep.equal({ action: "deny" });
    }
  });

  it("leaves the bank browser's webview alone, so bank pop-ups and links keep working", function () {
    const contents = guarded(fakeContents("webview", "https://bank.example/"), async () => {});
    expect(contents.handler).to.equal(null);
    expect(contents.listeners).to.deep.equal({});
  });

  it("keeps a plain link to another site out of the app window and opens it in the system browser", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    expect(navigate(contents, "will-navigate", "https://evil.example/")).to.equal(true);
    expect(opened).to.deep.equal(["https://evil.example/"]);
  });

  it("lets a link between the app's own pages navigate the app window", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    expect(navigate(contents, "will-navigate", "http://localhost:3000/scenarios/4")).to.equal(false);
    expect(opened).to.deep.equal([]);
  });

  it("blocks navigating the app window to another site or scheme; only http(s) goes to the system browser", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    for (const url of ["http://localhost:8080/", "http://example.com/", "file:///C:/Windows/notepad.exe", "data:text/html,x"]) {
      expect(navigate(contents, "will-navigate", url), url).to.equal(true);
    }
    expect(opened).to.deep.equal(["http://localhost:8080/", "http://example.com/"]);
  });

  it("opens no window for another local server, which would inherit the preload bridge", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    expect(contents.handler({ url: "http://localhost:8080/" })).to.deep.equal({ action: "deny" });
    expect(contents.handler({ url: "http://127.0.0.1:3000/" })).to.deep.equal({ action: "deny" });
    expect(opened).to.deep.equal(["http://localhost:8080/", "http://127.0.0.1:3000/"]);
  });

  it("opens no window for an opaque URL, even while the app window is on one", function () {
    const opened = [];
    const contents = guarded(fakeContents("window", "about:blank"), async (url) => opened.push(url));

    expect(contents.handler({ url: "data:text/html,<h1>x</h1>" })).to.deep.equal({ action: "deny" });
    expect(contents.handler({ url: "about:blank" })).to.deep.equal({ action: "deny" });
    expect(opened).to.deep.equal([]);
  });

  it("hands an external http link to the system browser, like https", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    expect(contents.handler({ url: "http://example.com/" })).to.deep.equal({ action: "deny" });
    expect(opened).to.deep.equal(["http://example.com/"]);
  });

  it("opens nothing for other schemes", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    expect(contents.handler({ url: "file:///C:/Windows/notepad.exe" })).to.deep.equal({ action: "deny" });
    expect(contents.handler({ url: "not a url" })).to.deep.equal({ action: "deny" });
    expect(opened).to.deep.equal([]);
  });

  it("hands a mailto: link to the system's mail client, from a window open or a navigation", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));
    const mail = "mailto:alex@fi-fore.com?subject=fi-fore%3A%20request%20or%20problem";

    expect(contents.handler({ url: mail })).to.deep.equal({ action: "deny" });
    expect(navigate(contents, "will-navigate", mail)).to.equal(true);
    expect(opened).to.deep.equal([mail, mail]);
  });

  it("still hands the app's own request mail, as buildRequestMailto writes it, to the mail client", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));
    const mail = buildRequestMailto({ version: "0.15.0", system: "Windows_NT 10.0.26300 x64" });

    expect(navigate(contents, "will-navigate", mail)).to.equal(true);
    expect(opened).to.deep.equal([mail]);
  });

  it("hands a simple draft to another address to the mail client: one address, subject and body (#2689)", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));
    const draft = "mailto:partner@example.com?subject=Question%20about%20a%20%2475.00%20charge&body=What%20was%20this%3F";

    expect(contents.handler({ url: draft })).to.deep.equal({ action: "deny" });
    expect(navigate(contents, "will-navigate", draft)).to.equal(true);
    expect(opened).to.deep.equal([draft, draft]);
  });

  it("refuses a mailto that carries a header besides subject and body (#2689)", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    for (const header of ["cc=evil%40x.example", "bcc=evil%40x.example", "to=evil%40x.example", "from=a%40x.example", "reply-to=a%40x.example"]) {
      const url = `mailto:partner@example.com?subject=hi&${header}`;
      expect(contents.handler({ url }), header).to.deep.equal({ action: "deny" });
      expect(navigate(contents, "will-navigate", url), header).to.equal(true);
    }
    expect(opened).to.deep.equal([]);
  });

  it("refuses a mailto to several addresses or to no valid address (#2689)", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    for (const url of ["mailto:a@x.example,b@y.example", "mailto:a@x.example%2Cb@y.example", "mailto:a@x.example;b@y.example", "mailto:other", "mailto:?to=a@x.example"]) {
      expect(contents.handler({ url }), url).to.deep.equal({ action: "deny" });
      expect(navigate(contents, "will-navigate", url), url).to.equal(true);
    }
    expect(opened).to.deep.equal([]);
  });

  it("refuses a mailto longer than MAIL_DRAFT_MAX_LENGTH (#2689)", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));
    const head = "mailto:partner@example.com?body=";
    const tooLong = head + "a".repeat(MAIL_DRAFT_MAX_LENGTH - head.length + 1);

    expect(contents.handler({ url: tooLong })).to.deep.equal({ action: "deny" });
    expect(navigate(contents, "will-navigate", tooLong)).to.equal(true);
    expect(opened).to.deep.equal([]);
  });

  it("refuses a mailto whose subject breaks onto a new header line (#2689)", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    for (const url of ["mailto:partner@example.com?subject=hi%0D%0ABcc:%20evil@x.example", "mailto:partner@example.com?subject=hi\r\nBcc: evil@x.example"]) {
      expect(contents.handler({ url }), JSON.stringify(url)).to.deep.equal({ action: "deny" });
      expect(navigate(contents, "will-navigate", url), JSON.stringify(url)).to.equal(true);
    }
    expect(opened).to.deep.equal([]);
  });

  it("refuses a request mailto that carries an attachment parameter", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    for (const param of ["attach=C%3A%5Cdata%5Cfi.duckdb", "attachment=C%3A%5Cdata%5Cfi.duckdb"]) {
      const url = `mailto:${REQUEST_ADDRESS}?subject=hi&${param}`;
      expect(contents.handler({ url }), param).to.deep.equal({ action: "deny" });
      expect(navigate(contents, "will-navigate", url), param).to.equal(true);
    }
    expect(opened).to.deep.equal([]);
  });

  it("still opens no other non-web scheme", function () {
    const opened = [];
    const contents = guarded(fakeContents(), async (url) => opened.push(url));

    for (const url of ["tel:+15551234", "sms:5551234", "javascript:alert(1)", "vscode://x", "ms-msdt:/id", "mailto"]) {
      expect(contents.handler({ url }), url).to.deep.equal({ action: "deny" });
      expect(navigate(contents, "will-navigate", url), url).to.equal(true);
    }
    expect(opened).to.deep.equal([]);
  });

  it("swallows a failed hand-off instead of leaving an unhandled rejection", async function () {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const originalError = console.error;
    console.error = () => {};
    try {
      const contents = guarded(fakeContents(), () => Promise.reject(new Error("no default browser")));
      contents.handler({ url: "https://bridge.simplefin.org/" });
      await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      console.error = originalError;
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).to.deep.equal([]);
  });
});
