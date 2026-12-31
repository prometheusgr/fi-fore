const { expect } = require("chai");
const sinon = require("sinon");
const {
  SHOW_IN_MAIN_WINDOW_CHANNEL,
  isAppRoute,
  createShowInMainWindowHandler,
  buildNavigateScript,
} = require("../dist/electron/showInMainWindow");
const { SETUP_GROUPS } = require("../dist/views/NavigationView");

describe("showInMainWindow (#509, #517)", () => {
  describe("isAppRoute", () => {
    it("accepts the app's own routes", () => {
      expect(isAppRoute("/days")).to.equal(true);
      expect(isAppRoute("/api/transactions")).to.equal(true);
    });

    it("accepts an app route with a section anchor (#735)", () => {
      expect(isAppRoute("/days#needs-review")).to.equal(true);
    });

    it("accepts every Setup page, so Set up a bank can hand off (#959)", () => {
      const urls = SETUP_GROUPS.flatMap((group) => group.items.map((item) => item.url));
      expect(urls).to.include("/api/bank-setup");
      for (const url of urls) expect(isAppRoute(url), url).to.equal(true);
    });

    it("accepts an app route with a query, as the Import result's links carry (#2584)", () => {
      const { toSortUrl } = require("../dist/models/CategoriesPage");
      const { PLAN_HISTORY_URL } = require("../dist/views/ForecastsView");
      for (const url of [
        toSortUrl({ importedFrom: "2026-11-01", importedTo: "2026-11-30" }),
        "/days?tab=review",
        "/api/transactions?dateFrom=2026-11-01&dateTo=2026-11-30",
        PLAN_HISTORY_URL,
        "/days?tab=review#needs-review",
      ]) {
        expect(isAppRoute(url), url).to.equal(true);
      }
    });

    it("rejects anything else", () => {
      for (const bad of [
        "/nope",
        "days",
        "//evil.example/days",
        "https://evil.example/days",
        "javascript:alert(1)",
        "/nope?x=1",
        "/days?",
        "/days?x=<b>",
        "/days?x=\"y",
        "/days?x=1?y=2",
        "/days/../etc",
        "/nope#needs-review",
        "/days#",
        "/days#a\"b",
        "/days#a#b",
        "",
        null,
        undefined,
        42,
      ]) {
        expect(isAppRoute(bad), String(bad)).to.equal(false);
      }
    });
  });

  describe("handler", () => {
    function setup() {
      const main = {
        isDestroyed: () => false,
        focus: sinon.stub(),
        webContents: {
          isLoading: sinon.stub().returns(false),
          once: sinon.stub(),
          executeJavaScript: sinon.stub().resolves(true),
        },
      };
      const importWin = { close: sinon.stub() };
      const onHandoff = sinon.stub();
      const ensureMainWindow = sinon.stub().resolves(main);
      const loadAppRoot = sinon.stub().resolves();
      const handler = createShowInMainWindowHandler({
        ensureMainWindow,
        onHandoff,
        loadAppRoot,
      });
      return { main, importWin, onHandoff, ensureMainWindow, loadAppRoot, handler };
    }

    it("uses a stable channel name", () => {
      expect(SHOW_IN_MAIN_WINDOW_CHANNEL).to.equal("show-in-main-window");
    });

    it("closes the import window, focuses main and loads the path there", async () => {
      const { main, importWin, onHandoff, handler } = setup();
      const result = await handler(importWin, "/api/transactions");
      expect(result).to.deep.equal({ ok: true });
      sinon.assert.calledWith(onHandoff, importWin);
      sinon.assert.calledOnce(importWin.close);
      sinon.assert.calledOnce(main.focus);
      const script = main.webContents.executeJavaScript.firstCall.args[0];
      expect(script).to.contain('"/api/transactions"');
      expect(script).to.contain("#main");
    });

    it("pushes the URL like a normal nav link so reload and back keep the page", () => {
      const script = buildNavigateScript("/api/transactions");
      expect(script).to.contain("hx-push-url");
      expect(script).to.contain('"/api/transactions"');
    });

    it("navigates the main window before closing the import window", async () => {
      const { main, importWin, handler } = setup();
      await handler(importWin, "/days");
      expect(main.webContents.executeJavaScript.calledBefore(importWin.close)).to.equal(true);
    });

    it("keeps the import window open when the main window cannot navigate", async () => {
      const { main, importWin, onHandoff, handler } = setup();
      main.webContents.executeJavaScript.rejects(new Error("htmx is not defined"));
      const result = await handler(importWin, "/days");
      expect(result).to.deep.equal({ ok: false });
      sinon.assert.notCalled(importWin.close);
      sinon.assert.notCalled(onHandoff);
    });

    it("keeps the import window open when the main window cannot be opened", async () => {
      const { importWin, onHandoff, ensureMainWindow, handler } = setup();
      ensureMainWindow.rejects(new Error("load failed"));
      const result = await handler(importWin, "/days");
      expect(result).to.deep.equal({ ok: false });
      sinon.assert.notCalled(importWin.close);
      sinon.assert.notCalled(onHandoff);
    });

    it("marks the hand-off before closing so the opener is not reloaded over the navigation", async () => {
      const { importWin, onHandoff, handler } = setup();
      await handler(importWin, "/days");
      expect(onHandoff.calledBefore(importWin.close)).to.equal(true);
    });

    it("waits for a main window that is still loading before running the script (#517)", async () => {
      const { main, importWin, handler } = setup();
      main.webContents.isLoading.returns(true);
      let finishLoad;
      main.webContents.once.callsFake((event, cb) => {
        if (event === "did-finish-load") finishLoad = cb;
      });
      const pending = handler(importWin, "/days");
      await new Promise((r) => setImmediate(r));
      sinon.assert.notCalled(main.webContents.executeJavaScript);
      finishLoad();
      expect(await pending).to.deep.equal({ ok: true });
      sinon.assert.calledOnce(main.webContents.executeJavaScript);
    });

    it("loads the app root when #main is absent from the main window (#517)", async () => {
      const { main, importWin, loadAppRoot, handler } = setup();
      main.webContents.executeJavaScript.resolves(false);
      const result = await handler(importWin, "/days");
      expect(result).to.deep.equal({ ok: true });
      sinon.assert.calledOnceWithExactly(loadAppRoot, main);
      const script = main.webContents.executeJavaScript.firstCall.args[0];
      expect(script).to.contain("#main");
      expect(script).to.contain("window.htmx");
    });

    it("does not load the app root when the path loaded in place (#517)", async () => {
      const { importWin, loadAppRoot, handler } = setup();
      await handler(importWin, "/days");
      sinon.assert.notCalled(loadAppRoot);
    });

    it("does nothing for a path that is not an app route", async () => {
      const { main, importWin, onHandoff, ensureMainWindow, handler } = setup();
      const result = await handler(importWin, "https://evil.example");
      expect(result).to.deep.equal({ ok: false });
      sinon.assert.notCalled(importWin.close);
      sinon.assert.notCalled(onHandoff);
      sinon.assert.notCalled(ensureMainWindow);
      sinon.assert.notCalled(main.webContents.executeJavaScript);
    });
  });
});
