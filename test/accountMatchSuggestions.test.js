const { expect } = require("chai");
const { suggestAccountMatches, inferAccountType } = require("../dist/services/accountMatchSuggestions");

// #2474: the Accounts step suggests where each account a file names goes.
describe("suggestAccountMatches (#2474)", function () {
  const checking = { id: 1, name: "Everyday Checking", account_type: "cash", closed_on: null };
  const card = { id: 2, name: "Rewards Card", account_type: "credit", closed_on: null };
  const savings = { id: 3, name: "Rainy Day Savings", account_type: "cash", closed_on: null };
  const oldCard = { id: 4, name: "Old Store Card", account_type: "credit", closed_on: "2025-03-01" };

  function byValue(suggestions) {
    return Object.fromEntries(suggestions.map((s) => [s.value, s]));
  }

  it("matches an Empower export's three accounts: same name, your one credit card, and a new one", function () {
    const result = byValue(
      suggestAccountMatches(
        ["Everyday Checking - Ending in 4444", "Rewards Visa - Ending in 9999", "Old Credit Union Savings"],
        {},
        [checking, card, savings],
      ),
    );

    expect(result["Everyday Checking - Ending in 4444"]).to.include({ accountId: 1, reason: "same-name" });
    expect(result["Rewards Visa - Ending in 9999"]).to.include({ accountId: 2, reason: "only-of-type", type: "credit" });
    expect(result["Old Credit Union Savings"]).to.include({ reason: "none", type: "cash" });
    expect(result["Old Credit Union Savings"].accountId).to.equal(undefined);
  });

  it("matches a name exactly, whatever its case and spacing", function () {
    const [only] = suggestAccountMatches(["  rewards card "], {}, [checking, card]);
    expect(only).to.include({ accountId: 2, reason: "same-name" });
  });

  it("puts a remembered match first, even over a name that matches another account", function () {
    const [only] = suggestAccountMatches(["Everyday Checking"], { "Everyday Checking": 3 }, [checking, savings]);
    expect(only).to.include({ accountId: 3, reason: "remembered" });
  });

  it("ignores a remembered match whose account is gone", function () {
    const [only] = suggestAccountMatches(["Everyday Checking"], { "Everyday Checking": 99 }, [checking]);
    expect(only).to.include({ accountId: 1, reason: "same-name" });
  });

  it("suggests by name only when one account fits", function () {
    const twin = { id: 5, name: "Everyday Checking 2", account_type: "cash", closed_on: null };
    const [only] = suggestAccountMatches(["Everyday Checking - Ending in 4444"], {}, [checking, twin]);
    expect(only.reason).to.equal("same-name");
    expect(only.accountId).to.equal(1);

    const [ambiguous] = suggestAccountMatches(["Checking"], {}, [checking, twin]);
    expect(ambiguous.reason).to.not.equal("same-name");
  });

  it("suggests by type only when you have one account of that type", function () {
    const secondCard = { id: 6, name: "Travel Card", account_type: "credit", closed_on: null };
    const [only] = suggestAccountMatches(["Platinum Visa"], {}, [checking, card, secondCard]);
    expect(only).to.include({ reason: "none", type: "credit" });
  });

  it("never suggests one account by type for two of the file's accounts", function () {
    const result = byValue(suggestAccountMatches(["Gold Mastercard", "Platinum Visa"], {}, [checking, card]));
    expect(result["Gold Mastercard"].reason).to.equal("none");
    expect(result["Platinum Visa"].reason).to.equal("none");
  });

  it("never suggests by type an account the file already matched by name", function () {
    const result = byValue(suggestAccountMatches(["Rewards Card", "Platinum Visa"], {}, [checking, card]));
    expect(result["Rewards Card"]).to.include({ accountId: 2, reason: "same-name" });
    expect(result["Platinum Visa"].reason).to.equal("none");
  });

  it("never suggests a closed account by a near name or by type", function () {
    const result = byValue(suggestAccountMatches(["Old Store Card - Ending in 1111", "Store Mastercard"], {}, [checking, oldCard]));
    expect(result["Old Store Card - Ending in 1111"].reason).to.equal("none");
    expect(result["Store Mastercard"].reason).to.equal("none");
  });

  it("never suggests one account by a near name for two of the file's accounts", function () {
    const plain = { id: 7, name: "Savings", account_type: "cash", closed_on: null };
    const result = byValue(suggestAccountMatches(["Ally Savings", "Marcus Savings"], {}, [plain]));
    expect(result["Ally Savings"].reason).to.equal("none");
    expect(result["Marcus Savings"].reason).to.equal("none");
  });

  it("never suggests by a near name an account of another type than the name implies", function () {
    const cash = { id: 8, name: "Cash", account_type: "cash", closed_on: null };
    const [only] = suggestAccountMatches(["Cash Rewards Visa"], {}, [cash]);
    expect(only).to.include({ reason: "none", type: "credit" });
  });

  it("never suggests by a near name an account another of the file's accounts has by its exact name", function () {
    const result = byValue(suggestAccountMatches(["Rewards Card", "Rewards Card Plus"], {}, [card]));
    expect(result["Rewards Card"]).to.include({ accountId: 2, reason: "same-name" });
    expect(result["Rewards Card Plus"].reason).to.equal("none");
  });

  it("leaves a blank Account cell without a suggestion", function () {
    const [only] = suggestAccountMatches([""], {}, [checking]);
    expect(only).to.include({ value: "", reason: "none" });
  });
});

describe("inferAccountType (#2474)", function () {
  it("reads a card, an investment and a bank account from the file's name", function () {
    expect(inferAccountType("Rewards Visa - Ending in 9999")).to.equal("credit");
    expect(inferAccountType("AMEX Gold")).to.equal("credit");
    expect(inferAccountType("Roth IRA")).to.equal("investment");
    expect(inferAccountType("Company 401(k)")).to.equal("investment");
    expect(inferAccountType("Old Credit Union Savings")).to.equal("cash");
    expect(inferAccountType("Joint Checking")).to.equal("cash");
    expect(inferAccountType("Discover Savings")).to.equal("cash");
    expect(inferAccountType("Amex High Yield Savings")).to.equal("cash");
    expect(inferAccountType("Visa Debit Card")).to.equal("cash");
    expect(inferAccountType("Vanguard Index Fund")).to.equal("investment");
    expect(inferAccountType("Emergency Fund")).to.equal(undefined);
    expect(inferAccountType("Navy Federal Credit Union Visa")).to.equal("credit");
    expect(inferAccountType("Credit Union Checking")).to.equal("cash");
    expect(inferAccountType("Mystery")).to.equal(undefined);
  });
});
