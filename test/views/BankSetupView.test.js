const { expect } = require("chai");

const { generateBankSetupContent, generateBankRow } = require("../../dist/views/BankSetupView");

const account = (id, name, bankId = null) => ({ id, name, account_type: "cash", bank_id: bankId });

describe("Bank Setup guidance (#978)", () => {
  const paypal = { id: 1, name: "PayPal", url: "https://paypal.com/login" };
  const noUrl = { id: 2, name: "Chase", url: null };

  it("offers Create account on a bank with a login URL and no account", () => {
    const row = generateBankRow(paypal, []);
    expect(row).to.match(
      /<button[^>]*hx-post="\/api\/banks\/1\/create-account"[^>]*data-testid="create-account-1"[^>]*>Create account<\/button>/,
    );
  });

  it("does not offer it once an account is linked, or when the bank has no URL", () => {
    expect(generateBankRow(paypal, [account(5, "PayPal Balance", 1)])).to.not.include("Create account");
    expect(generateBankRow(noUrl, [])).to.not.include("Create account");
  });

  it("after creating, says so and offers Open in bank browser → for that bank's tab", () => {
    const html = generateBankSetupContent({
      banks: [paypal],
      accounts: [account(5, "PayPal", 1)],
      notice: { kind: "created", accountName: "PayPal", bankId: 1 },
    });
    const notice = html.match(/<div[^>]*data-testid="account-created"[\s\S]*?<\/div>/)[0];
    expect(notice).to.include("alert-success");
    expect(notice).to.include("Created account PayPal");
    expect(notice).to.match(/<a[^>]*href="\/api\/import\?option=download&amp;bank=1"[^>]*>Open in bank browser →<\/a>/);
  });

  it("explains a failed create as an error alert", () => {
    const html = generateBankSetupContent({
      banks: [paypal],
      accounts: [],
      notice: { kind: "error", message: "An account with this name already exists" },
    });
    expect(html).to.match(/class="alert alert-error"[^>]*data-testid="account-create-error"/);
    expect(html).to.include("already exists");
  });

  it("escapes the account name in the notice", () => {
    const html = generateBankSetupContent({
      banks: [paypal],
      accounts: [],
      notice: { kind: "created", accountName: "<i>x</i>", bankId: 1 },
    });
    expect(html).to.not.include("<i>x</i>");
  });

  it("shows no notice unless asked", () => {
    const html = generateBankSetupContent({ banks: [paypal], accounts: [] });
    expect(html).to.not.include("account-created");
    expect(html).to.not.include("account-create-error");
  });
});
