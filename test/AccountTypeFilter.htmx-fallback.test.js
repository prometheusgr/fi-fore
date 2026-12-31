const { expect } = require("chai");
const { JSDOM, VirtualConsole } = require("jsdom");
const sinon = require("sinon");

const { generateAccountTypeFilter } = require("../dist/views/reconciliation/components/AccountTypeFilter");

const { reconciliationClientScript } = require("./helpers/reconciliationClientScript");
const clientScript = reconciliationClientScript();

function loadFilter(url, { withHtmx, virtualConsole }) {
  const dom = new JSDOM(
    `<!DOCTYPE html><html><body><div id="main">${generateAccountTypeFilter(["cash"], "2026-01")}</div></body></html>`,
    { runScripts: "dangerously", url, virtualConsole },
  );
  const { window } = dom;
  sinon.stub(window.console, "log");
  window.scrollTo = () => {};
  if (withHtmx) window.htmx = { ajax: sinon.stub().resolves() };
  const script = window.document.createElement("script");
  script.textContent = clientScript;
  window.document.body.appendChild(script);
  return window;
}

function check(window, value) {
  const box = window.document.querySelector(`input[value="${value}"]`);
  box.checked = true;
  box.dispatchEvent(new window.Event("change", { bubbles: true }));
}

describe("AccountTypeFilter (#304: wired by reconciliation-controller.js)", function () {
  afterEach(function () {
    sinon.restore();
  });

  it("emits no script and no inline handlers", function () {
    const html = generateAccountTypeFilter(["cash"], "2026-01");
    expect(html).to.not.include("<script");
    expect(html).to.not.match(/\son[a-z]+=/);
    expect(html).to.include('data-month="2026-01"');
  });

  it("reloads the Days view with the month and checked account types, once per change", function () {
    const window = loadFilter("http://localhost/days?month=2026-01", { withHtmx: true });
    check(window, "credit");

    expect(window.htmx.ajax.calledOnce).to.equal(true);
    const [verb, url, opts] = window.htmx.ajax.firstCall.args;
    expect(verb).to.equal("GET");
    expect(url).to.equal("/days?month=2026-01&accountTypes=cash&accountTypes=credit");
    expect(opts).to.deep.equal({ target: "#main" });
  });

  it("reloads the reconciliation month outside the Days view", function () {
    const window = loadFilter("http://localhost/api/reconciliation/2026-01", { withHtmx: true });
    check(window, "investment");

    expect(window.htmx.ajax.firstCall.args[1]).to.equal(
      "/api/reconciliation/2026-01?accountTypes=cash&accountTypes=investment",
    );
  });

  it("falls back to navigation without htmx", function () {
    // jsdom can't navigate; it reports the attempt, which is what the fallback does.
    const navigations = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", (err) => navigations.push(err.message));
    const window = loadFilter("http://localhost/days?month=2026-01", { withHtmx: false, virtualConsole });
    check(window, "credit");
    expect(navigations.some((m) => m.includes("navigation"))).to.equal(true);
  });
});
