const { expect } = require("chai");
const {
  isAppSender,
  guardHandle,
  guardListener,
  pickDialogOptions,
} = require("../dist/electron/ipcGuard");

const PORT = 3004;
const fromUrl = (url) => ({ senderFrame: url === null ? null : { url } });

describe("Electron IPC guard (#1649)", () => {
  describe("isAppSender", () => {
    it("accepts the app's own pages on its port", () => {
      expect(isAppSender(fromUrl(`http://localhost:${PORT}/days`), PORT)).to.equal(true);
      expect(isAppSender(fromUrl(`http://127.0.0.1:${PORT}/api/backup`), PORT)).to.equal(true);
    });

    it("refuses a bank page, another port, a data: page or a vanished frame", () => {
      expect(isAppSender(fromUrl("https://bank.example/login"), PORT)).to.equal(false);
      expect(isAppSender(fromUrl(`http://localhost:${PORT + 1}/`), PORT)).to.equal(false);
      expect(isAppSender(fromUrl(`http://localhost.evil.example:${PORT}/`), PORT)).to.equal(false);
      expect(isAppSender(fromUrl("data:text/html,hi"), PORT)).to.equal(false);
      expect(isAppSender(fromUrl("not a url"), PORT)).to.equal(false);
      expect(isAppSender(fromUrl(null), PORT)).to.equal(false);
    });
  });

  describe("guardHandle", () => {
    it("runs the handler for a trusted sender", async () => {
      const handle = guardHandle(() => true, (_event, value) => value * 2);
      expect(await handle({}, 21)).to.equal(42);
    });

    it("rejects an untrusted sender without running the handler", async () => {
      let ran = false;
      const handle = guardHandle(() => false, () => {
        ran = true;
      });
      let error;
      try {
        await handle({});
      } catch (err) {
        error = err;
      }
      expect(error).to.be.instanceOf(Error);
      expect(ran).to.equal(false);
    });
  });

  describe("guardListener", () => {
    it("ignores an untrusted sender", () => {
      let calls = 0;
      const listen = guardListener((event) => event.ok, () => {
        calls += 1;
      });
      listen({ ok: false });
      listen({ ok: true });
      expect(calls).to.equal(1);
    });
  });

  describe("pickDialogOptions", () => {
    it("keeps the fields the backup and import views send", () => {
      const options = {
        title: "Save Database Backup",
        defaultPath: "fi-fore-backup.sqlite",
        filters: [{ name: "SQLite Backup", extensions: ["sqlite"] }],
        properties: ["createDirectory"],
      };
      expect(pickDialogOptions(options)).to.deep.equal(options);
    });

    it("keeps the dialog purpose that selects the remembered folder (#1879)", () => {
      expect(pickDialogOptions({ purpose: "backup" })).to.deep.equal({ purpose: "backup" });
    });

    it("drops every other field and malformed values", () => {
      const picked = pickDialogOptions({
        title: 42,
        defaultPath: "C:/x",
        message: "hi",
        securityScopedBookmarks: true,
        filters: [{ name: "ok", extensions: ["csv", 3] }, "junk", { name: "empty", extensions: [1] }],
        properties: ["openDirectory", "dontAddToRecent", 7],
      });
      expect(picked).to.deep.equal({
        defaultPath: "C:/x",
        filters: [{ name: "ok", extensions: ["csv"] }],
        properties: ["openDirectory"],
      });
    });

    it("returns an empty object for a non-object", () => {
      expect(pickDialogOptions(null)).to.deep.equal({});
      expect(pickDialogOptions("x")).to.deep.equal({});
    });
  });
});
