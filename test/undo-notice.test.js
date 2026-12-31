/** Shared Undo notice (#284), loaded as the browser loads it. */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const sinon = require("sinon");
const { getAllSharedStyles } = require("../dist/views/SharedStyles");

const source = fs.readFileSync(path.join(process.cwd(), "public", "undo-notice.js"), "utf8");

function load() {
  const dom = new JSDOM(
    `<!DOCTYPE html><body><section id="host"><div class="section-header"></div></section></body>`,
    { runScripts: "outside-only", url: "http://localhost/" },
  );
  const { window } = dom;
  const clock = sinon.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  window.setTimeout = global.setTimeout;
  window.clearTimeout = global.clearTimeout;
  window.eval(source);
  const anchor = window.document.querySelector(".section-header");
  const notice = () => window.document.querySelector('[data-testid="undo-notice"]');
  return { window, clock, anchor, notice };
}

describe("UndoNotice (#284)", () => {
  afterEach(() => sinon.restore());

  it("shows the message with an Undo button right after the anchor, as a status region", () => {
    const { window, anchor, notice } = load();
    window.UndoNotice.show({ anchor, message: "Deleted 1 item", onUndo() {}, focus: true });

    const el = notice();
    expect(anchor.nextElementSibling).to.equal(el);
    expect(el.getAttribute("role")).to.equal("status");
    expect(el.className).to.equal("alert alert-info undo-notice");
    expect(el.textContent).to.include("Deleted 1 item");
    const undo = el.querySelector('button[data-action="undo"]');
    expect(undo.textContent).to.equal("Undo");
    expect(window.document.activeElement).to.equal(undo);
    expect(el.querySelector("[onclick]")).to.equal(null);
  });

  it("runs onUndo once and removes the notice when Undo is clicked", () => {
    const { window, anchor, notice } = load();
    const onUndo = sinon.spy();
    window.UndoNotice.show({ anchor, message: "Deleted", onUndo });

    notice().querySelector('[data-action="undo"]').click();

    expect(onUndo.calledOnce).to.equal(true);
    expect(notice()).to.equal(null);
  });

  it("goes away on its own after the undo window and not before", () => {
    const { window, clock, anchor, notice } = load();
    const onUndo = sinon.spy();
    window.UndoNotice.show({ anchor, message: "Deleted", onUndo });

    clock.tick(window.UndoNotice.UNDO_WINDOW_MS - 1);
    expect(notice()).to.not.equal(null);
    clock.tick(1);
    expect(notice()).to.equal(null);
    expect(onUndo.called).to.equal(false);
  });

  it("keeps the notice while focus is inside it, then expires after focus leaves", () => {
    const { window, clock, anchor, notice } = load();
    window.UndoNotice.show({ anchor, message: "Deleted", onUndo() {}, focus: true });
    const undo = notice().querySelector("button");

    clock.tick(window.UndoNotice.UNDO_WINDOW_MS * 3);
    expect(notice()).to.not.equal(null);
    undo.blur();
    clock.tick(window.UndoNotice.UNDO_WINDOW_MS);
    expect(notice()).to.equal(null);
  });

  it("shows one notice at a time", () => {
    const { window, anchor } = load();
    window.UndoNotice.show({ anchor, message: "First", onUndo() {} });
    window.UndoNotice.show({ anchor, message: "Second", onUndo() {} });

    const all = window.document.querySelectorAll('[data-testid="undo-notice"]');
    expect(all).to.have.length(1);
    expect(all[0].textContent).to.include("Second");
  });

  it("is styled by the shared styles and loaded by the app shell", () => {
    expect(getAllSharedStyles()).to.include(".undo-notice");
    const shell = fs.readFileSync(path.join(process.cwd(), "public", "index.html"), "utf8");
    expect(shell).to.include('src="/undo-notice.js"');
  });
});
