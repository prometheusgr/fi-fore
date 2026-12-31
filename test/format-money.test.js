/** Browser money formatter, loaded as the browser loads it, must match the server formatMoney (#283). */

const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const { formatMoney } = require("../dist/views/BaseView");
const { generateImportWindowPage } = require("../dist/views/NavigationView");

const source = fs.readFileSync(path.join(__dirname, "../public/format-money.js"), "utf8");

function loadBrowserFormatter() {
  const dom = new JSDOM("<!DOCTYPE html><body></body>", { runScripts: "outside-only" });
  dom.window.eval(source);
  return dom.window.FormatMoney;
}

describe("FormatMoney (browser)", () => {
  const amounts = [0, 1, -1, 0.5, -0.5, 1234.56, -1234.56, 1000000, -9876543.21, 0.005, 99.999];

  it("matches BaseView.formatMoney() for each amount", () => {
    const FormatMoney = loadBrowserFormatter();
    for (const amount of amounts) {
      expect(FormatMoney.format(amount), String(amount)).to.equal(formatMoney(amount));
    }
  });

  it("rounds to whole dollars when asked", () => {
    const FormatMoney = loadBrowserFormatter();
    expect(FormatMoney.format(1234.56, { whole: true })).to.equal("$1,235");
    expect(FormatMoney.format(-1234.56, { whole: true })).to.equal("-$1,235");
  });

  it("is loaded app-wide by the app shell and the import window", () => {
    const shell = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    expect(shell).to.include('src="/format-money.js"');
    expect(generateImportWindowPage("Import", "<p></p>")).to.include('src="/format-money.js"');
  });
});

describe("formatMoney whole dollars (#1598)", () => {
  const whole = (amount) => formatMoney(amount, { whole: true });

  it("rounds to whole dollars with a sign and thousands separators", () => {
    expect(whole(1245.5)).to.equal("$1,246");
    expect(whole(-60)).to.equal("-$60");
    expect(whole(-1234.56)).to.equal("-$1,235");
    expect(whole(0)).to.equal("$0");
  });

  it("shows a balance that rounds to zero without a minus sign", () => {
    expect(whole(-0.4)).to.equal("$0");
  });

  it("matches FormatMoney.format(amount, { whole: true }) in the browser", () => {
    const FormatMoney = loadBrowserFormatter();
    for (const amount of [0, 1, -1, 0.5, -0.5, -0.4, 1234.56, -1234.56, 1000000, -9876543.21, 99.999]) {
      expect(FormatMoney.format(amount, { whole: true }), String(amount)).to.equal(whole(amount));
    }
  });
});
