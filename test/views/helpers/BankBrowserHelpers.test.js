const { expect } = require("chai");

let BankBrowserHelpers;
try {
  BankBrowserHelpers = require("../../../dist/views/helpers/BankBrowserHelpers");
} catch {
  BankBrowserHelpers = require("../../../src/views/helpers/BankBrowserHelpers");
}

const { groupAccountsByBank, downloadSetup } = BankBrowserHelpers;

function makeAccount(id, name, bankId = null) {
  return { id, name, account_type: "cash", bank_id: bankId };
}

function makeEntry(account, bankId, bankUrl) {
  return {
    account,
    bank: bankId != null ? { id: bankId, name: `Bank${bankId}`, url: bankUrl } : null,
    mapping: null,
  };
}

describe("groupAccountsByBank", () => {
  it("returns empty array when no entries", () => {
    expect(groupAccountsByBank([])).to.deep.equal([]);
  });

  it("excludes entries with no bank", () => {
    const entries = [makeEntry(makeAccount(1, "Checking"), null, null)];
    expect(groupAccountsByBank(entries)).to.deep.equal([]);
  });

  it("excludes entries where bank has no URL", () => {
    const entries = [makeEntry(makeAccount(1, "Checking"), 1, null)];
    expect(groupAccountsByBank(entries)).to.deep.equal([]);
  });

  it("excludes entries where bank has empty URL", () => {
    const entries = [makeEntry(makeAccount(1, "Checking"), 1, "")];
    expect(groupAccountsByBank(entries)).to.deep.equal([]);
  });

  it("groups two accounts with the same bank into one tab", () => {
    const bank = { id: 10, name: "Capital One", url: "https://capitalone.com" };
    const entries = [
      { account: makeAccount(1, "Checking", 10), bank, mapping: null },
      { account: makeAccount(2, "Credit", 10), bank, mapping: null },
    ];
    const tabs = groupAccountsByBank(entries);
    expect(tabs).to.have.length(1);
    expect(tabs[0].tabLabel).to.equal("Capital One · 2 accounts");
    expect(tabs[0].url).to.equal("https://capitalone.com");
    expect(tabs[0].accounts).to.have.length(2);
  });

  it("creates separate tabs for accounts at different banks", () => {
    const bank1 = { id: 1, name: "Chase", url: "https://chase.com" };
    const bank2 = { id: 2, name: "Wells Fargo", url: "https://wellsfargo.com" };
    const entries = [
      { account: makeAccount(10, "Chase Checking", 1), bank: bank1, mapping: null },
      { account: makeAccount(20, "WF Savings", 2), bank: bank2, mapping: null },
    ];
    const tabs = groupAccountsByBank(entries);
    expect(tabs).to.have.length(2);
    const labels = tabs.map((t) => t.tabLabel);
    expect(labels).to.include("Chase · Chase Checking");
    expect(labels).to.include("Wells Fargo · WF Savings");
  });

  it("tabId is set to the bank id as string", () => {
    const bank = { id: 42, name: "My Bank", url: "https://mybank.com" };
    const entries = [
      { account: makeAccount(1, "Account A", 42), bank, mapping: null },
    ];
    const tabs = groupAccountsByBank(entries);
    expect(tabs[0].tabId).to.equal("42");
  });

  it("tabLabel names the bank and its one account", () => {
    const bank = { id: 5, name: "Capital One", url: "https://capitalone.com" };
    const entries = [
      { account: makeAccount(1, "Checking", 5), bank, mapping: null },
    ];
    const tabs = groupAccountsByBank(entries);
    expect(tabs[0].tabLabel).to.equal("Capital One · Checking");
  });

  it("preserves account order within a group", () => {
    const bank = { id: 10, name: "Big Bank", url: "https://bigbank.com" };
    const acc1 = makeAccount(1, "AAA Checking", 10);
    const acc2 = makeAccount(2, "BBB Savings", 10);
    const entries = [
      { account: acc1, bank, mapping: null },
      { account: acc2, bank, mapping: null },
    ];
    const tabs = groupAccountsByBank(entries);
    expect(tabs[0].accounts[0].account.id).to.equal(1);
    expect(tabs[0].accounts[1].account.id).to.equal(2);
  });

  it("handles three accounts: two at same bank, one at different bank", () => {
    const bank1 = { id: 1, name: "Bank A", url: "https://banka.com" };
    const bank2 = { id: 2, name: "Bank B", url: "https://bankb.com" };
    const entries = [
      { account: makeAccount(1, "A Checking", 1), bank: bank1, mapping: null },
      { account: makeAccount(2, "A Savings", 1), bank: bank1, mapping: null },
      { account: makeAccount(3, "B Checking", 2), bank: bank2, mapping: null },
    ];
    const tabs = groupAccountsByBank(entries);
    expect(tabs).to.have.length(2);
    const bankATab = tabs.find((t) => t.tabId === "1");
    expect(bankATab.accounts).to.have.length(2);
    const bankBTab = tabs.find((t) => t.tabId === "2");
    expect(bankBTab.accounts).to.have.length(1);
  });

  it("passes through mapping on each entry", () => {
    const bank = { id: 1, name: "Test Bank", url: "https://test.com" };
    const mapping = { id: 99, account_id: 1, mapping_name: "Default" };
    const entries = [
      { account: makeAccount(1, "Checking", 1), bank, mapping },
    ];
    const tabs = groupAccountsByBank(entries);
    expect(tabs[0].accounts[0].mapping).to.deep.equal(mapping);
  });
});

describe("downloadSetup (#978)", () => {
  const withUrl = { id: 1, name: "PayPal", url: "https://paypal.com/login" };
  const noUrl = { id: 2, name: "Chase", url: null };

  it("is no-bank when no bank has a login URL, even with accounts and URL-less banks", () => {
    expect(downloadSetup([], [])).to.deep.equal({ state: "no-bank" });
    expect(downloadSetup([noUrl], [makeAccount(1, "Checking", 2)])).to.deep.equal({ state: "no-bank" });
  });

  it("is no-account when the banks with a URL have no linked account, naming the first", () => {
    const other = { id: 3, name: "Chase", url: "https://chase.com" };
    expect(downloadSetup([withUrl, other], [makeAccount(1, "Checking")])).to.deep.equal({
      state: "no-account",
      bankName: "PayPal",
      bankId: 1,
    });
  });

  it("is ready when a bank with a URL has an account, naming every ready bank", () => {
    const other = { id: 3, name: "Chase", url: "https://chase.com" };
    const accounts = [makeAccount(1, "PayPal Balance", 1), makeAccount(2, "Chase Checking", 3)];
    expect(downloadSetup([withUrl, other], accounts)).to.deep.equal({
      state: "ready",
      bankNames: ["PayPal", "Chase"],
    });
  });
});
