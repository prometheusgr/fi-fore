const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const fs = require("fs");
const path = require("path");

describe("Update notification banner", function () {
  let document;
  let dom;

  beforeEach(function () {
    dom = new JSDOM(`<!DOCTYPE html><html><body></body></html>`, {
      runScripts: "dangerously",
    });
    document = dom.window.document;
    const script = document.createElement("script");
    script.textContent = fs.readFileSync(
      path.join(process.cwd(), "public", "update-notification.js"),
      "utf8",
    );
    document.body.appendChild(script);
    document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
  });

  it("creates the banner element on body", function () {
    expect(document.getElementById("update-notification-banner")).to.not.be
      .null;
  });

  it("banner is hidden by default", function () {
    const banner = document.getElementById("update-notification-banner");
    expect(["none", ""]).to.include(banner.style.display);
  });

  it("dismiss button uses the shared btn-close class, no inline style", function () {
    const dismiss = document.getElementById("update-banner-dismiss");
    expect(dismiss.classList.contains("btn-close")).to.equal(true);
    expect(dismiss.hasAttribute("style")).to.equal(false);
  });

  it("shared button styles define btn-close", function () {
    const { getButtonStyles } = require("../dist/views/SharedStyles");
    expect(getButtonStyles()).to.include(".btn-close");
  });

  it("has a dismiss button", function () {
    expect(document.getElementById("update-banner-dismiss")).to.not.be.null;
  });

  it("has a primary action button", function () {
    expect(document.getElementById("update-banner-btn")).to.not.be.null;
  });

  it("has a message element", function () {
    expect(document.getElementById("update-banner-message")).to.not.be.null;
  });

  it("does not create duplicate banner on multiple DOMContentLoaded events", function () {
    document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
    const banners = document.querySelectorAll("#update-notification-banner");
    expect(banners.length).to.equal(1);
  });
});

describe("Update notification banner release notes", function () {
  let dom;
  let document;
  let trigger;

  function load(savedState) {
    dom = new JSDOM(`<!DOCTYPE html><html><body></body></html>`, {
      runScripts: "dangerously",
      url: "http://localhost/",
    });
    document = dom.window.document;
    if (savedState) {
      dom.window.sessionStorage.setItem("fi-fore:update-banner-state", savedState);
    }
    const listeners = {};
    dom.window.electronAPI = {
      onUpdateAvailable: (cb) => (listeners.available = cb),
      onUpdateDownloaded: (cb) => (listeners.downloaded = cb),
      startUpdateDownload: () => {},
    };
    trigger = (event, data) => listeners[event](data);
    const script = document.createElement("script");
    script.textContent = fs.readFileSync(
      path.join(process.cwd(), "public", "update-notification.js"),
      "utf8",
    );
    document.body.appendChild(script);
    document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
  }

  beforeEach(() => load());

  const toggle = () => document.getElementById("update-banner-notes-toggle");
  const notes = () => document.getElementById("update-banner-notes");

  it("offers What's new, collapsed, when the update has notes", function () {
    trigger("available", { version: "0.8.0", releaseNotes: "- New thing" });

    expect(toggle().hidden).to.equal(false);
    expect(toggle().textContent).to.equal("What's new");
    expect(toggle().getAttribute("aria-expanded")).to.equal("false");
    expect(notes().hidden).to.equal(true);
  });

  it("shows the notes when What's new is clicked", function () {
    trigger("available", { version: "0.8.0", releaseNotes: "- New thing" });
    toggle().click();

    expect(notes().hidden).to.equal(false);
    expect(notes().textContent).to.equal("\u2022 New thing");
    expect(toggle().getAttribute("aria-expanded")).to.equal("true");
  });

  it("shows Markdown notes as readable text", function () {
    trigger("available", {
      version: "0.8.0",
      releaseNotes: "### New\n\n- **Folder import** of CSV files\n* Faster `sync`",
    });

    expect(notes().textContent).to.equal("New\n\n• Folder import of CSV files\n• Faster sync");
  });

  it("renders notes as text, not HTML", function () {
    trigger("available", { version: "0.8.0", releaseNotes: "<img src=x onerror=alert(1)>" });

    expect(notes().querySelector("img")).to.equal(null);
    expect(notes().textContent).to.equal("<img src=x onerror=alert(1)>");
  });

  it("hides What's new when the update has no notes", function () {
    trigger("available", { version: "0.8.0" });

    expect(toggle().hidden).to.equal(true);
  });

  it("keeps the notes after the download finishes", function () {
    trigger("available", { version: "0.8.0", releaseNotes: "- New thing" });
    trigger("downloaded");

    expect(toggle().hidden).to.equal(false);
    expect(notes().textContent).to.equal("\u2022 New thing");
  });

  it("restores the notes after navigating to another page", function () {
    trigger("available", { version: "0.8.0", releaseNotes: "- New thing" });
    const saved = dom.window.sessionStorage.getItem("fi-fore:update-banner-state");

    load(saved);

    expect(toggle().hidden).to.equal(false);
    expect(notes().textContent).to.equal("\u2022 New thing");
  });

  it("uses the shared button classes", function () {
    expect(document.getElementById("update-banner-btn").className).to.equal("btn btn-primary");
    expect(toggle().className).to.equal("btn btn-secondary");
  });
});

describe("Update notification banner download states", function () {
  const sinon = require("sinon");
  const STALL_MS = 60 * 1000;
  let dom;
  let document;
  let clock;
  let listeners;
  let downloadCalls;

  function load(savedState) {
    dom = new JSDOM(`<!DOCTYPE html><html><body></body></html>`, {
      runScripts: "dangerously",
      url: "http://localhost/",
    });
    document = dom.window.document;
    clock = sinon.useFakeTimers({ global: dom.window });
    if (savedState) {
      dom.window.sessionStorage.setItem("fi-fore:update-banner-state", savedState);
    }
    listeners = {};
    downloadCalls = 0;
    dom.window.electronAPI = {
      onUpdateAvailable: (cb) => (listeners.available = cb),
      onUpdateDownloaded: (cb) => (listeners.downloaded = cb),
      onUpdateDownloadProgress: (cb) => (listeners.progress = cb),
      onUpdateError: (cb) => (listeners.error = cb),
      startUpdateDownload: () => {
        downloadCalls += 1;
        return Promise.resolve();
      },
    };
    const script = document.createElement("script");
    script.textContent = fs.readFileSync(
      path.join(process.cwd(), "public", "update-notification.js"),
      "utf8",
    );
    document.body.appendChild(script);
    document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
  }

  const banner = () => document.getElementById("update-notification-banner");
  const msg = () => document.getElementById("update-banner-message").textContent;
  const btn = () => document.getElementById("update-banner-btn");

  function startDownload() {
    listeners.available({ version: "0.8.0" });
    btn().click();
  }

  beforeEach(() => load());
  afterEach(() => clock.restore());

  it("shows percent and megabytes while downloading", function () {
    startDownload();
    listeners.progress({ percent: 42.4, transferred: 12.3e6, total: 29.1e6 });

    expect(msg()).to.equal("Downloading update… 42% (12.3 of 29.1 MB)");
    expect(btn().disabled).to.equal(true);
    expect(banner().getAttribute("aria-busy")).to.equal("true");
  });

  it("keeps the last progress after navigating to another page", function () {
    startDownload();
    listeners.progress({ percent: 42, transferred: 12.3e6, total: 29.1e6 });
    const saved = dom.window.sessionStorage.getItem("fi-fore:update-banner-state");
    clock.restore();

    load(saved);

    expect(msg()).to.contain("42%");
    expect(btn().disabled).to.equal(true);
  });

  it("shows a failed download as an error with Retry", function () {
    startDownload();
    listeners.error({ message: "net::ERR_CONNECTION_RESET\nat stack line" });

    expect(msg()).to.equal("Download failed: net::ERR_CONNECTION_RESET");
    expect(btn().textContent).to.equal("Retry");
    expect(btn().disabled).to.equal(false);
    expect(banner().className).to.equal("alert alert-error");
    expect(banner().getAttribute("aria-busy")).to.equal("false");
  });

  it("Retry starts the download again", function () {
    startDownload();
    listeners.error({ message: "boom" });
    btn().click();

    expect(downloadCalls).to.equal(2);
    expect(btn().textContent).to.equal("Downloading…");
    expect(btn().disabled).to.equal(true);
    expect(banner().className).to.equal("alert alert-info");
  });

  it("ignores updater errors when no download is running", function () {
    listeners.available({ version: "0.8.0" });
    listeners.error({ message: "update check failed" });

    expect(msg()).to.contain("Update available");
    expect(btn().textContent).to.equal("Download Update");
  });

  it("surfaces a stall when no progress arrives", function () {
    startDownload();
    clock.tick(STALL_MS - 1);
    expect(btn().disabled).to.equal(true);

    clock.tick(1);

    expect(msg()).to.equal(
      "Download stalled: no progress for 60 seconds. Check your connection and retry.",
    );
    expect(btn().textContent).to.equal("Retry");
    expect(btn().disabled).to.equal(false);
    expect(banner().className).to.equal("alert alert-error");
  });

  it("progress pushes the stall deadline back", function () {
    startDownload();
    clock.tick(STALL_MS - 1000);
    listeners.progress({ percent: 10, transferred: 1e6, total: 10e6 });
    clock.tick(STALL_MS - 1000);

    expect(btn().disabled).to.equal(true);
    expect(msg()).to.contain("10%");
  });

  it("still watches for a stall after navigating mid-download", function () {
    startDownload();
    const saved = dom.window.sessionStorage.getItem("fi-fore:update-banner-state");
    clock.restore();

    load(saved);
    clock.tick(STALL_MS);

    expect(btn().textContent).to.equal("Retry");
  });

  it("tracks the download when the page includes the script twice", function () {
    const again = document.createElement("script");
    again.textContent = fs.readFileSync(
      path.join(process.cwd(), "public", "update-notification.js"),
      "utf8",
    );
    document.body.appendChild(again);
    document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));

    startDownload();
    listeners.progress({ percent: 42, transferred: 12.3e6, total: 29.1e6 });

    expect(msg()).to.contain("42%");
  });

  it("shows transferred megabytes when the total size is unknown", function () {
    startDownload();
    listeners.progress({ percent: 0, transferred: 3.2e6, total: 0 });

    expect(msg()).to.equal("Downloading update… 3.2 MB");
  });

  it("progress does not bring back a dismissed banner", function () {
    startDownload();
    document.getElementById("update-banner-dismiss").click();
    listeners.progress({ percent: 50, transferred: 5e6, total: 10e6 });

    expect(banner().style.display).to.equal("none");
  });

  it("switches to Restart & Install on success and stops the stall watch", function () {
    startDownload();
    listeners.progress({ percent: 100, transferred: 29.1e6, total: 29.1e6 });
    listeners.downloaded();
    clock.tick(STALL_MS * 2);

    expect(btn().textContent).to.equal("Restart & Install");
    expect(btn().disabled).to.equal(false);
    expect(banner().className).to.equal("alert alert-info");
  });
});
