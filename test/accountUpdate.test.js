const { expect } = require("chai");
const { accountUpdate, updateActionLabel, updateSourceWord } = require("../dist/utils/accountUpdate");

describe("accountUpdate: how an account gets updated, and the one action that does it (#2382)", () => {
  const ally = { name: "Ally Bank", url: "https://ally.example/login" };
  const chase = { name: "Chase", url: null };
  const base = { provider: null, reauth: false, bank: null, bankSite: true, importRoute: null };

  it("a live connection is a sync, updated by Sync", () => {
    expect(accountUpdate({ ...base, provider: "simplefin", bank: chase })).to.deep.equal({
      source: "sync",
      provider: "simplefin",
      bankName: "Chase",
      action: "sync",
    });
  });

  it("a connection that needs a sign-in is updated by Reconnect", () => {
    expect(accountUpdate({ ...base, provider: "simplefin", reauth: true })).to.include({ source: "sync", action: "reconnect" });
  });

  it("a hand-imported account at a bank with a website is the bank website in the desktop app, opened by the bank browser", () => {
    expect(accountUpdate({ ...base, bank: ally })).to.deep.equal({ source: "bank-site", provider: null, bankName: "Ally Bank", action: "bank-site" });
  });

  it("the same account is a CSV import where the bank browser can't open (server mode)", () => {
    expect(accountUpdate({ ...base, bank: ally, bankSite: false })).to.include({ source: "csv", action: "import-csv" });
  });

  it("a hand-imported account without a bank website, or without a bank, is a CSV import", () => {
    expect(accountUpdate({ ...base, bank: chase })).to.include({ source: "csv", bankName: "Chase", action: "import-csv" });
    expect(accountUpdate(base)).to.include({ source: "csv", bankName: null, action: "import-csv" });
  });

  it("an account whose last import was an uploaded CSV is a CSV import, even at a bank with a website (#2397)", () => {
    expect(accountUpdate({ ...base, bank: ally, importRoute: "upload" })).to.include({ source: "csv", bankName: "Ally Bank", action: "import-csv" });
  });

  it("an account whose last import came through the bank browser is the bank website (#2397)", () => {
    expect(accountUpdate({ ...base, bank: ally, importRoute: "bank-browser" })).to.include({ source: "bank-site", action: "bank-site" });
    expect(accountUpdate({ ...base, bank: ally, importRoute: "bank-browser", bankSite: false })).to.include({ source: "csv", action: "import-csv" });
  });

  it("names each source in one word for the glyph and the card", () => {
    expect(updateSourceWord(accountUpdate({ ...base, provider: "simplefin" }))).to.equal("SimpleFIN");
    expect(updateSourceWord(accountUpdate(base))).to.equal("CSV import");
    expect(updateSourceWord(accountUpdate({ ...base, bank: ally }))).to.equal("Bank website");
  });

  it("labels each action as its button reads", () => {
    expect(["reconnect", "sync", "bank-site", "import-csv"].map(updateActionLabel)).to.deep.equal([
      "Reconnect SimpleFIN",
      "Sync with SimpleFIN",
      "Open bank site",
      "Import CSV",
    ]);
  });
});
