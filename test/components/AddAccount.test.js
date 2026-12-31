const { expect } = require("chai");
const {
  renderAddAccount,
  SIMPLEFIN_CONNECT_URL,
  SIMPLEFIN_LINK_URL,
  MANUAL_ADD_URL,
} = require("../../dist/views/components/AddAccount");

// #1294: one Add account action on Import and Accounts, SimpleFIN first, manual add as the fallback.
describe("AddAccount component (#1294)", () => {
  const base = { id: "accounts", simpleFinConnected: false, manualInPlace: true };

  it("is a disclosure: a toggle that names its closed panel", () => {
    const html = renderAddAccount(base);
    expect(html).to.include('data-controller="add-account"');
    expect(html).to.match(/<button type="button"[^>]*data-action="toggle-add-account"[^>]*aria-expanded="false"[^>]*aria-controls="add-account-panel-accounts"/);
    expect(html).to.match(/id="add-account-panel-accounts"[^>]*hidden/);
    expect(html).to.include(">Add account<");
  });

  it("offers SimpleFIN first, then manual add", () => {
    const html = renderAddAccount(base);
    const simpleFin = html.indexOf('data-testid="add-account-simplefin"');
    const manual = html.indexOf('data-testid="add-account-manual"');
    expect(simpleFin).to.be.greaterThan(-1);
    expect(manual).to.be.greaterThan(simpleFin);
  });

  it("links to the SimpleFIN connect flow when nothing is connected yet", () => {
    const html = renderAddAccount(base);
    expect(SIMPLEFIN_CONNECT_URL).to.equal("/api/import?option=sync");
    expect(html).to.include(`href="${SIMPLEFIN_CONNECT_URL}"`);
    expect(html).to.include("Connect with SimpleFIN");
  });

  it("takes a caller's connect URL (the Import window keeps its window flag)", () => {
    const url = "/api/import?standalone=true&option=sync";
    const html = renderAddAccount({ ...base, connectUrl: url });
    expect(html).to.include(`href="${url}"`);
  });

  it("opens SimpleFIN's account mapping once a bank is connected", () => {
    const html = renderAddAccount({ ...base, simpleFinConnected: true });
    expect(html).to.include(`href="${SIMPLEFIN_LINK_URL}"`);
    expect(html).to.include("Link a SimpleFIN account");
    expect(html).not.to.include("Connect with SimpleFIN");
  });

  it("opens the Create Account dialog in place on the Accounts page", () => {
    const html = renderAddAccount(base);
    expect(html).to.match(/<button type="button"[^>]*class="btn btn-secondary create-account-btn"[^>]*data-testid="add-account-manual"[^>]*>Add manually<\/button>/);
  });

  it("links to Accounts with the dialog open from elsewhere", () => {
    const html = renderAddAccount({ ...base, id: "import", manualInPlace: false });
    expect(MANUAL_ADD_URL).to.equal("/api/accounts?from=import&add=manual");
    expect(html).to.match(new RegExp(`<a [^>]*href="${MANUAL_ADD_URL.replace(/[?&]/g, "\\$&")}"[^>]*data-testid="add-account-manual"`));
  });

  it("hands app pages to the main window from the Import window", () => {
    const html = renderAddAccount({ ...base, id: "import", manualInPlace: false, standalone: true, simpleFinConnected: true });
    expect(html.match(/data-action="show-in-main-window"/g)).to.have.length(2);
  });

  it("uses the primary style for the toggle only when asked", () => {
    expect(renderAddAccount({ ...base, primary: true })).to.match(/class="btn btn-primary"[^>]*data-action="toggle-add-account"/);
    expect(renderAddAccount(base)).to.match(/class="btn btn-secondary"[^>]*data-action="toggle-add-account"/);
  });

  it("says what SimpleFIN costs and what manual add is for", () => {
    const html = renderAddAccount(base);
    expect(html).to.include("about $15/yr");
    expect(html).to.include("Bank not there?");
  });

  it("has no inline handlers", () => {
    const html = renderAddAccount({ ...base, simpleFinConnected: true, manualInPlace: false });
    expect(html).not.to.match(/\son[a-z]+=/i);
  });
});
