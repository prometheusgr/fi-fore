const { expect } = require("chai");
const { matchEvidence, isOtherPayee } = require("../dist/services/matchScore");

// #2383: the suggested row shows why fi-fore matched, from the scorer's own inputs.
describe("matchEvidence (#2383)", () => {
  const plan = { category: "Utilities", forecasted_amount: -160, notes: "Power and water", account_type: "credit" };
  const charge = {
    category: "Utilities",
    amount: -168.31,
    description: "POS DEBIT CITY OF SPRINGFIELD POWER & WATER REF 99-1234-55",
    account_type: "cash",
  };

  it("names the words the charge and the plan share, from each side", () => {
    const evidence = matchEvidence(plan, charge);
    expect(evidence.name).to.deep.include({ charge: ["power", "water"], plan: ["power", "water"] });
  });

  it("matches a word one side holds inside a longer one, as the scorer does", () => {
    const evidence = matchEvidence({ ...plan, notes: "Netflix" }, { ...charge, description: "NETFLIXCOM 866-579-7172" });
    expect(evidence.name).to.deep.include({ charge: ["netflixcom"], plan: ["netflix"] });
  });

  it("says the names share nothing when both carry one", () => {
    const evidence = matchEvidence({ ...plan, notes: "Gym" }, charge);
    expect(evidence.name).to.deep.equal({ charge: [], plan: [], chargeRuns: [], planRuns: [], scored: false });
  });

  it("says a charge with no name words is another payee when the scorer does, else leaves the name out", () => {
    expect(matchEvidence({ ...plan, notes: "Rent to John" }, { ...charge, description: "ZELLE 0423" }).name).to.deep.equal({
      charge: [], plan: [], chargeRuns: [], planRuns: [], scored: false,
    });
    expect(matchEvidence({ ...plan, notes: "Unit 1043 storage" }, { ...charge, description: "CHECK 1043" }).name).to.equal(undefined);
  });

  it("finds the word holding a short name, not a stray letter", () => {
    expect(matchEvidence({ ...plan, notes: "TV" }, { ...charge, description: "T-MOBILE DIRECTV" }).name.charge).to.deep.equal(["directv"]);
  });

  it("leaves the name out when the plan stores no notes", () => {
    const evidence = matchEvidence({ ...plan, notes: null }, charge);
    expect(evidence.name).to.equal(undefined);
  });

  it("gives the amount gap in the plan's direction, in cents", () => {
    expect(matchEvidence(plan, charge).amountGap).to.equal(8.31);
    expect(matchEvidence(plan, { ...charge, amount: -150 }).amountGap).to.equal(-10);
    expect(matchEvidence(plan, { ...charge, amount: -160 }).amountGap).to.equal(0);
    expect(matchEvidence({ ...plan, forecasted_amount: 2000 }, { ...charge, amount: 2100 }).amountGap).to.equal(100);
  });

  it("compares account types only when both sides store one, never the scorer's cash default", () => {
    expect(matchEvidence(plan, charge).accountType).to.deep.equal({ plan: "credit", charge: "cash" });
    expect(matchEvidence({ ...plan, account_type: null }, charge).accountType).to.equal(undefined);
    expect(matchEvidence(plan, { ...charge, account_type: undefined }).accountType).to.equal(undefined);
    expect(matchEvidence({ ...plan, account_type: "Credit" }, { ...charge, account_type: "CREDIT" }).accountType).to.deep.equal({ plan: "credit", charge: "credit" });
  });

  it("finds a two-letter payee inside a longer word, as the scorer's whole-name check does", () => {
    const evidence = matchEvidence({ ...plan, notes: "BP" }, { ...charge, description: "BPGAS STATION 0042" });
    expect(evidence.name).to.deep.include({ charge: ["bpgas"], plan: ["bp"] });
  });

  it("marks a two-letter word inside a longer one only when nothing longer is shared", () => {
    const words = (notes, description) => matchEvidence({ ...plan, notes }, { ...charge, description }).name.charge;
    expect(words("LA Fitness", "LA FITNESS ATLANTA GA")).to.deep.equal(["la", "fitness"]);
    expect(words("LA Fitness", "LAZ PARKING FITNESS CTR")).to.deep.equal(["fitness"]);
    expect(words("TV", "DIRECTV NOW 800-555")).to.deep.equal(["directv"]);
    expect(words("TV", "DIRECTV STV TVNOW 800-555")).to.deep.equal(["directv"]);
  });

  it("says whether the shared name earned the scorer's description points", () => {
    const scored = (notes, description) => matchEvidence({ ...plan, notes }, { ...charge, description }).name.scored;
    expect(scored("Streaming", "Streaming Service")).to.equal(true);
    expect(scored("Gas", "VEGAS CASINO 0042")).to.equal(false);
  });

  it("agrees with the scorer's payee test on ordinary names", () => {
    const pairs = [
      ["LA Fitness", "LAZ PARKING 0042"],
      ["TV Licence", "TVNZ ONDEMAND"],
      ["BP", "BPGAS STATION 0042"],
      ["Power and water", charge.description],
      ["Gym", charge.description],
      ["Netflix", "NETFLIX.COM 4471902"],
      ["TV", "DIRECTV NOW 800-555"],
      ["LA Fitness", "LA PARKING 0042"],
      ["Joe's", "JOES PIZZA 0042"],
    ];
    for (const [notes, description] of pairs) {
      const { name } = matchEvidence({ ...plan, notes }, { ...charge, description });
      expect(name.plan.length === 0, `${notes} / ${description}`).to.equal(isOtherPayee(description, notes));
    }
  });

  it("shares Joe's and JOES, with where each sits in its own text (#2390)", () => {
    const description = "JOES PIZZA #12";
    const { name } = matchEvidence({ ...plan, notes: "Joe's Pizza" }, { ...charge, description });
    expect(name.plan).to.deep.equal(["joes", "pizza"]);
    expect(name.charge).to.deep.equal(["joes", "pizza"]);
    expect(name.chargeRuns.map((r) => description.slice(r.start, r.end))).to.deep.equal(["JOES", "PIZZA"]);
    expect(name.planRuns.map((r) => "Joe's Pizza".slice(r.start, r.end))).to.deep.equal(["Joe's", "Pizza"]);
  });

  it("shares Joe with JOES too (#2390)", () => {
    const { name } = matchEvidence({ ...plan, notes: "Joe" }, { ...charge, description: "JOES PIZZA 0042" });
    expect(name.charge).to.deep.equal(["joes"]);
  });

  it("does not share 'of' or 'and' between different payees (#2390)", () => {
    const share = (notes, description) => matchEvidence({ ...plan, notes }, { ...charge, description }).name;
    expect(share("Bank of America", "BANK OF THE WEST").charge).to.deep.equal(["bank"]);
    expect(share("Bank of America", "CITY OF SPRINGFIELD").charge).to.deep.equal([]);
    expect(share("Power and water", "SPRINGFIELD LANDSCAPING").charge).to.deep.equal([]);
    expect(share("Power and water", "GAS AND ELECTRIC").charge).to.deep.equal([]);
  });
});
