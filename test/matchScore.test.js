const { expect } = require("chai");
const { scoreMatch } = require("../dist/services/matchScore");

describe("scoreMatch description weight (#534)", function () {
  const forecast = {
    category: "Groceries",
    forecasted_amount: -100,
    notes: "Trader Joes market",
  };

  it("same amount with unrelated description scores below similar description with nearby amount", function () {
    const sameAmountUnrelated = scoreMatch(
      forecast,
      { category: "Groceries", amount: -100, description: "Shell gasoline" },
      [],
    );
    const similarDescriptionNearbyAmount = scoreMatch(
      forecast,
      { category: "Groceries", amount: -60, description: "Trader Joes" },
      [],
    );
    expect(similarDescriptionNearbyAmount.confidence).to.be.greaterThan(
      sameAmountUnrelated.confidence,
    );
  });

  it("a similar description is worth at least as much as a very similar amount", function () {
    const amountOnly = scoreMatch(
      { ...forecast, notes: null },
      { category: "Other", amount: -100 },
      [],
    );
    const descriptionOnly = scoreMatch(
      forecast,
      { category: "Other", amount: -10, description: "Trader Joes" },
      [],
    );
    expect(descriptionOnly.confidence).to.be.at.least(amountOnly.confidence);
  });
});

describe("scoreMatch vendor descriptions with changing references (#1413)", function () {
  const plan = (notes) => ({ category: "Insurance", forecasted_amount: -142.5, notes });
  const charge = (description) => ({ category: "Bills", amount: -142.5, description });
  const score = (notes, description) => scoreMatch(plan(notes), charge(description), []);
  const descriptionReason = (result) => result.reasons.filter((r) => r.endsWith("description"));

  const sameVendorPairs = [
    ["ACME INSURANCE POLICY 88213 NOV", "ACME INSURANCE POLICY 88213 DEC"],
    ["ACME INS PMT REF 4471902", "ACME INS PMT REF 5530018"],
    ["Acme Insurance", "ACME INSURANCE CO POLICY 88213 PMT REF 4471902 11/03"],
    ["Northwind Mutual 000123", "Northwind Mutual 000456"],
    ["Northwind Mutual", "NORTHWIND MUTUAL 2026-11-03"],
    ["Northwind Mutual", "Northwind Mutual 11/03/26"],
    ["Northwind Mutual", "Northwind Mutual 03.11.2026"],
    ["Northwind Mutual", "NORTHWIND MUTUAL 03NOV26"],
    ["Northwind Mutual", "Northwind Mutual NOV 03"],
    ["Northwind Mutual Ins", "NORTHWIND-MUTUAL*INS #88213"],
    ["Contoso Life A7K29QX", "contoso life b3m81zp"],
    ["Contoso Life", "CONTOSO LIFE, ID: 99-1234-55"],
    ["Trader Joe’s", "TRADER JOES #552"],
    ["Northwind Mutual", "NORTHWIND MUTUAL CO 88213"],
    ["Netflix", "NETFLIX.COM 4471902"],
    ["Netflix", "NOV 03 NETFLIX.COM"],
    ["May Dental", "ACH MAY DENTAL 4471902"],
    ["24-Hour Fitness", "24-HOUR FITNESS 11/03"],
    ["Chase card 5678", "CHASE CARD 5678 AUTOPAY"],
    ["Chase card 5678", "NOV 03 CHASE CARD 5678 (11/03)"],
    ["Chase Visa XXXX5678", "CHASE VISA *5678"],
  ];

  for (const [notes, description] of sameVendorPairs) {
    it(`"${description}" scores like an exact "${notes}"`, function () {
      expect(descriptionReason(score(notes, description))).to.deep.equal(["very similar description"]);
      expect(score(notes, description).confidence).to.equal(score(notes, notes).confidence);
    });
  }

  const differentVendorPairs = [
    ["only a reference number", "Acme Insurance 88213", "Bolt Energy 88213"],
    ["only payment markers and a reference", "ACME INS PMT REF 4471902", "BOLT GAS PMT REF 4471902"],
    ["only a month", "Acme Insurance NOV", "Bolt Energy NOV"],
    ["only a date", "Acme Insurance 2026-11-03", "Bolt Energy 2026-11-03"],
    ["only a store number", "Acme 552", "Bolt 552"],
    ["only a payment app", "Venmo John", "VENMO JANE"],
  ];

  for (const [shared, notes, description] of differentVendorPairs) {
    it(`two vendors sharing ${shared} get no description points`, function () {
      expect(descriptionReason(score(notes, description))).to.deep.equal([]);
    });
  }

  const notTheSamePayee = [
    ["another card's last four digits", "Chase card 1234", "CHASE CARD 5678 AUTOPAY"],
    ["a masked card number", "Chase card 1234", "CHASE CARD XXXX5678"],
    ["the plan's suffix as a reference", "Chase card 1234", "CHASE CARD 5678 REF 1234"],
    ["a vendor named for a month", "Dental", "MAY DENTAL"],
    ["a different unit", "Apt 12B HOA", "APT 14C HOA"],
    ["a different route number", "Route 66 Diner", "ROUTE 101 DINER"],
    ["a longer name containing the plan's", "Shell", "SHELLY PMT 4471902"],
    ["a one-word payment rail", "Check", "CHECK 1043"],
    ["a payee named for a month", "Zelle to April", "ZELLE TO MAY"],
    ["a masked card in the plan", "Chase Visa XXXX1234", "CHASE VISA XXXX5678"],
    ["the plan's number on another rail", "Check 1043", "POS DEBIT 1043"],
    ["a different vendor code", "Super8", "MOTEL6"],
  ];

  for (const [differs, notes, description] of notTheSamePayee) {
    it(`a charge differing by ${differs} gains no exact-vendor points`, function () {
      expect(descriptionReason(score(notes, description))).to.not.include("very similar description");
    });
  }

  it("two vendors sharing one generic word stay no closer than partly similar", function () {
    expect(descriptionReason(score("Acme Insurance", "Bolt Insurance"))).to.deep.equal([
      "somewhat similar description",
    ]);
  });

  it("a vendor named for a month keeps that word", function () {
    expect(descriptionReason(score("May Dental", "PMT JAN DENTAL"))).to.not.include("very similar description");
  });

  it("a vendor name made of digits still matches itself exactly", function () {
    expect(descriptionReason(score("1800FLOWERS", "1800FLOWERS"))).to.deep.equal(["very similar description"]);
  });

  it("adds the exact-vendor 45 points to unchanged account, category, amount and sign points", function () {
    expect(scoreMatch(plan(null), charge("ACME INS PMT REF 4471902"), []).confidence).to.equal(
      Math.round((50 / 115) * 100),
    );
    expect(score("Acme Ins", "ACME INS PMT REF 4471902").confidence).to.equal(Math.round((95 / 115) * 100));
  });
});

describe("scoreMatch weights and amount tiers (#1650)", function () {
  const forecast = { category: "Groceries", forecasted_amount: -100, account_type: "cash" };
  const base = { category: "Groceries", amount: -100, account_type: "cash" };
  const score = (overrides, descendants = []) => scoreMatch(forecast, { ...base, ...overrides }, descendants);
  const percent = (points) => Math.round((points / 115) * 100);

  const cases = [
    ["account, category, exact amount and sign", {}, [], 80, ["matching account type", "same category", "very similar amount"]],
    ["a different account type", { account_type: "credit" }, [], 70, ["same category", "very similar amount"]],
    ["a child category", { category: "Produce" }, ["Produce"], 65, ["matching account type", "child category match", "very similar amount"]],
    ["an unrelated category", { category: "Fuel" }, [], 50, ["matching account type", "very similar amount"]],
    ["an amount 10% off, on the tier edge", { amount: -90 }, [], 68, ["matching account type", "same category", "similar amount"]],
    ["an amount 20% off", { amount: -80 }, [], 68, ["matching account type", "same category", "similar amount"]],
    ["an amount 40% off", { amount: -60 }, [], 58, ["matching account type", "same category", "somewhat similar amount"]],
    ["an amount 60% off", { amount: -40 }, [], 50, ["matching account type", "same category"]],
  ];

  for (const [name, overrides, descendants, points, reasons] of cases) {
    it(`scores ${name} at ${points} points`, function () {
      const result = score(overrides, descendants);
      expect(result.confidence).to.equal(percent(points));
      expect(result.reasons).to.deep.equal(reasons);
    });
  }

  it("zeroes the score when the signs differ", function () {
    expect(score({ amount: 100 }).confidence).to.equal(0);
  });

  it("treats a missing account type as cash", function () {
    expect(scoreMatch({ ...forecast, account_type: null }, { ...base, account_type: null }, []).reasons).to.include("matching account type");
  });
});

describe("scoreMatch account type case (#2383)", function () {
  it("counts a plan type stored in capitals as the charge's type", function () {
    const plan = { category: "Other", forecasted_amount: -10, account_type: "Credit" };
    const charge = { category: "Other", amount: -10, account_type: "credit" };
    expect(scoreMatch(plan, charge, []).reasons).to.include("matching account type");
  });
});

// #2390: filler words are never a payee's name words; the one tokenizer feeds the score, the evidence and the highlights.
describe("nameWordsOf (#2390)", function () {
  const { nameWordsOf, isOtherPayee } = require("../dist/services/matchScore");
  const words = (text) => nameWordsOf(text).map((w) => w.word);

  it("drops filler words such as and, of, for and city", function () {
    expect(words("Power and water")).to.deep.equal(["power", "water"]);
    expect(words("CITY OF SPRINGFIELD FOR THE WIN")).to.deep.equal(["springfield", "win"]);
  });

  it("reads Joe's as joes, the way JOES is read", function () {
    expect(words("Joe's Pizza")).to.deep.equal(["joes", "pizza"]);
    expect(words("JOES PIZZA #12")).to.deep.equal(["joes", "pizza"]);
    expect(words("AT&T Wireless")).to.deep.equal(["att", "wireless"]);
  });

  it("drops punctuation around and between words", function () {
    expect(words("(Netflix), \"Spotify\"; gym.")).to.deep.equal(["netflix", "spotify", "gym"]);
  });

  it("gives each word's place in the original text", function () {
    const text = "Pay Joe's, now";
    const [pay, joes] = nameWordsOf(text);
    expect(text.slice(pay.start, pay.end)).to.equal("Pay");
    expect(text.slice(joes.start, joes.end)).to.equal("Joe's");
  });

  it("does not make two payees alike on filler alone", function () {
    expect(isOtherPayee("CITY OF SPRINGFIELD POWER AND WATER", "Gas and electric")).to.equal(true);
    expect(isOtherPayee("SPRINGFIELD LANDSCAPING", "Power and water")).to.equal(true);
    expect(isOtherPayee("CITY OF SPRINGFIELD", "Bank of America")).to.equal(true);
  });

  it("does not call Joe's another payee than JOES PIZZA 0042", function () {
    expect(isOtherPayee("JOES PIZZA 0042", "Joe's")).to.equal(false);
    expect(isOtherPayee("AT&T WIRELESS 1234", "ATT*BILL")).to.equal(false);
  });
});
