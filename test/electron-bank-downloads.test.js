const { expect } = require("chai");
const sinon = require("sinon");
const path = require("path");
const {
  BANK_DOWNLOAD_CHANNELS,
  handleBankDownload,
} = require("../dist/electron/bankDownloads");

function fakeDownloadItem(filename) {
  let doneListener = null;
  return {
    getFilename: () => filename,
    setSavePath: sinon.spy(),
    once: (event, listener) => {
      if (event === "done") doneListener = listener;
    },
    finish: (state) => doneListener({}, state),
  };
}

describe("Bank browser download handling", () => {
  const saveDir = path.join("tmp", "fi-fore");

  function savedPath(item) {
    return item.setSavePath.firstCall.args[0];
  }

  it("saves the download into the save directory, keeping the original name", () => {
    const item = fakeDownloadItem("export.csv");

    handleBankDownload(item, saveDir, () => null);

    expect(path.dirname(savedPath(item))).to.equal(saveDir);
    expect(path.basename(savedPath(item))).to.match(/-export\.csv$/);
  });

  it("gives two downloads with the same name distinct save paths", () => {
    const first = fakeDownloadItem("export.csv");
    const second = fakeDownloadItem("export.csv");

    handleBankDownload(first, saveDir, () => null);
    handleBankDownload(second, saveDir, () => null);

    expect(savedPath(first)).to.not.equal(savedPath(second));
  });

  it("sends bank-download-complete with saved path and filename when completed", () => {
    const item = fakeDownloadItem("export.csv");
    const target = { send: sinon.spy() };

    handleBankDownload(item, saveDir, () => target);
    item.finish("completed");

    sinon.assert.calledOnceWithExactly(
      target.send,
      BANK_DOWNLOAD_CHANNELS.complete,
      savedPath(item),
      "export.csv",
    );
    expect(BANK_DOWNLOAD_CHANNELS.complete).to.equal("bank-download-complete");
  });

  ["interrupted", "cancelled"].forEach((state) => {
    it(`sends bank-download-failed with filename and state when ${state}`, () => {
      const item = fakeDownloadItem("export.ofx");
      const target = { send: sinon.spy() };

      handleBankDownload(item, saveDir, () => target);
      item.finish(state);

      sinon.assert.calledOnceWithExactly(
        target.send,
        BANK_DOWNLOAD_CHANNELS.failed,
        "export.ofx",
        state,
      );
    });
  });

  ["..", ".", "", `..${path.sep}..${path.sep}evil.csv`].forEach((suggested) => {
    it(`keeps suggested filename ${JSON.stringify(suggested)} inside the save directory`, () => {
      const item = fakeDownloadItem(suggested);

      handleBankDownload(item, saveDir, () => null);

      expect(path.dirname(savedPath(item))).to.equal(saveDir);
      expect(path.basename(savedPath(item))).to.not.match(/^\.{1,2}$/);
    });
  });

  it("does not throw when no window is available to notify", () => {
    const item = fakeDownloadItem("export.csv");

    handleBankDownload(item, saveDir, () => null);

    expect(() => item.finish("completed")).to.not.throw();
  });
});

describe("Bank browser download cleanup", () => {
  const fs = require("fs");
  const os = require("os");
  const {
    discardBankDownload,
    sweepBankDownloads,
  } = require("../dist/electron/bankDownloads");
  let saveDir;

  beforeEach(() => {
    saveDir = fs.mkdtempSync(path.join(os.tmpdir(), "bank-dl-test-"));
  });

  afterEach(() => {
    fs.rmSync(saveDir, { recursive: true, force: true });
  });

  function writeFile(name) {
    const filePath = path.join(saveDir, name);
    fs.writeFileSync(filePath, "date,amount\n2026-01-01,1\n");
    return filePath;
  }

  it("discards an unprocessed bank download (account selector cancelled / no account)", () => {
    const filePath = writeFile("fi-fore-bank-abc-export.csv");

    discardBankDownload(filePath, saveDir);

    expect(fs.existsSync(filePath)).to.equal(false);
  });

  it("refuses to discard files that are not bank downloads", () => {
    const other = writeFile("export.csv");

    discardBankDownload(other, saveDir);
    discardBankDownload(path.join(saveDir, "..", "fi-fore-bank-x.csv"), saveDir);

    expect(fs.existsSync(other)).to.equal(true);
  });

  it("does not throw when the download is already gone", () => {
    expect(() =>
      discardBankDownload(path.join(saveDir, "fi-fore-bank-gone.csv"), saveDir),
    ).to.not.throw();
  });

  it("sweeps leftover bank downloads but keeps unrelated temp files", () => {
    const stale = writeFile("fi-fore-bank-old-export.csv");
    const other = writeFile("fi-fore-restore-x.sqlite");

    sweepBankDownloads(saveDir);

    expect(fs.existsSync(stale)).to.equal(false);
    expect(fs.existsSync(other)).to.equal(true);
  });

  it("discards a completed download when its window is destroyed before processing", () => {
    const item = fakeDownloadItem("export.csv");
    let destroyedListener = null;
    const target = {
      send: sinon.spy(),
      once: (event, listener) => {
        if (event === "destroyed") destroyedListener = listener;
      },
    };

    handleBankDownload(item, saveDir, () => target);
    const savePath = item.setSavePath.firstCall.args[0];
    fs.writeFileSync(savePath, "data");
    item.finish("completed");
    destroyedListener();

    expect(fs.existsSync(savePath)).to.equal(false);
  });
  it("registers one destroyed listener per window and discards all its pending downloads", () => {
    const listeners = [];
    const target = {
      send: sinon.spy(),
      once: (event, listener) => {
        if (event === "destroyed") listeners.push(listener);
      },
    };
    const paths = ["a.csv", "b.csv"].map((name) => {
      const item = fakeDownloadItem(name);
      handleBankDownload(item, saveDir, () => target);
      const savePath = item.setSavePath.firstCall.args[0];
      fs.writeFileSync(savePath, "data");
      item.finish("completed");
      return savePath;
    });

    expect(listeners).to.have.length(1);
    listeners[0]();
    paths.forEach((p) => expect(fs.existsSync(p)).to.equal(false));
  });
});
