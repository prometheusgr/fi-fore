// What the household owns changes in value (#2611): a rate per thing, else its kind's default, compounded from its As of month.

const { expect } = require("chai");
const { ownedGrowthRate, ownedRateDefaultsOf } = require("../dist/models/OwnedAsset");
const { ownedGroupPathsOf, ownedPathsOf, ownedTotalsByYear, valueAfter } = require("../dist/services/ownedGrowth");

const defaults = ownedRateDefaultsOf({ home_value_rate: 3, car_value_rate: -15, other_value_rate: 0 });

const home = { id: 11, kind: "home", name: "Our home", value: 400000, value_month: "2026-12", loan_account_id: null, growth_rate: null };
const car = { id: 12, kind: "car", name: "Hatchback", value: 20000, value_month: "2026-12", loan_account_id: 4, growth_rate: null };
const span = { currentYear: 2026, yearsAhead: 3 };

describe("ownedGrowthRate (#2611)", () => {
  it("takes its kind's default with no rate of its own", () => {
    expect(ownedGrowthRate(home, defaults)).to.deep.equal({ rate: 3, isDefault: true });
    expect(ownedGrowthRate(car, defaults)).to.deep.equal({ rate: -15, isDefault: true });
    expect(ownedGrowthRate({ kind: "other" }, defaults)).to.deep.equal({ rate: 0, isDefault: true });
  });

  it("takes its own rate over the default, 0 too", () => {
    expect(ownedGrowthRate({ ...car, growth_rate: -8 }, defaults)).to.deep.equal({ rate: -8, isDefault: false });
    expect(ownedGrowthRate({ ...home, growth_rate: 0 }, defaults)).to.deep.equal({ rate: 0, isDefault: false });
  });
});

describe("valueAfter (#2611)", () => {
  it("compounds a year at the rate, and part of a year by the months", () => {
    expect(valueAfter(100000, 3, 12)).to.equal(103000);
    expect(valueAfter(100000, 3, 24)).to.equal(106090);
    expect(valueAfter(20000, -15, 12)).to.equal(17000);
    expect(valueAfter(10000, 10, 6)).to.equal(10488.09);
  });

  it("holds the value with no months gone by, or an As of month still ahead", () => {
    expect(valueAfter(20000, -15, 0)).to.equal(20000);
    expect(valueAfter(20000, -15, -3)).to.equal(20000);
  });

  it("never goes below $0", () => {
    expect(valueAfter(20000, -100, 12)).to.equal(0);
    expect(valueAfter(20000, -150, 18)).to.equal(0);
  });
});

describe("ownedPathsOf (#2611)", () => {
  it("runs each thing to each year's end from the entered value, held this year, at its rate", () => {
    const [homePath, carPath] = ownedPathsOf([home, { ...car, value_month: "2025-12" }], defaults, span, []);
    expect(homePath).to.deep.include({ id: 11, name: "Our home", kind: "home", rate: 3, isDefault: true, value: 400000, valueMonth: "2026-12" });
    expect(homePath.yearEnd).to.deep.equal([400000, 412000, 424360, 437090.8]);
    expect(carPath.yearEnd).to.deep.equal([20000, 17000, 14450, 12282.5]);
  });

  it("holds this year at the entered value however old its As of month, then compounds from next year (#2617)", () => {
    const [old] = ownedPathsOf([{ ...home, value_month: "2015-06" }], defaults, span, []);
    expect(old.yearEnd).to.deep.equal([400000, 412000, 424360, 437090.8]);
  });

  it("still holds an As of month in a later year until it arrives (#2617)", () => {
    const [later] = ownedPathsOf([{ ...home, value_month: "2027-12" }], defaults, span, []);
    expect(later.yearEnd).to.deep.equal([400000, 400000, 412000, 424360]);
  });

  it("adds every thing up year by year", () => {
    const paths = ownedPathsOf([home, car], defaults, span, []);
    expect(ownedTotalsByYear(paths, 3)).to.deep.equal([420000, 429000, 438810, 449373.3]);
    expect(ownedTotalsByYear([], 3)).to.deep.equal([0, 0, 0, 0]);
  });

  it("reads equity each year as the value less what its loan owes then, and the years it is worth less", () => {
    const loan = { accountId: 4, name: "Car loan", yearEnd: [-19000, -15000, -11000, -7000] };
    const [carPath] = ownedPathsOf([car], defaults, span, [loan]);
    expect(carPath.loan).to.deep.equal({ accountId: 4, name: "Car loan" });
    expect(carPath.equityYearEnd).to.deep.equal([1000, 2000, 3450, 5282.5]);
    expect(carPath.shortYears).to.equal(null);

    const deep = { ...loan, yearEnd: [-19500, -18000, -15000, -9000] };
    const [short] = ownedPathsOf([car], defaults, span, [deep]);
    expect(short.equityYearEnd).to.deep.equal([500, -1000, -550, 3282.5]);
    expect(short.shortYears).to.deep.equal({ from: 2027, to: 2028 });
  });

  it("has no equity with no loan, or one Year doesn't project", () => {
    const [homePath, carPath] = ownedPathsOf([home, car], defaults, span, []);
    expect(homePath.loan).to.equal(null);
    expect(homePath.equityYearEnd).to.equal(null);
    expect(carPath.equityYearEnd).to.equal(null);
  });

describe("ownedPathsOf with a loan shared by two things (#2614)", () => {
  const second = { ...home, id: 13, name: "Cottage", value: 100000, loan_account_id: 4 };
  const shared = { ...car, loan_account_id: 4 };
  const loan = { accountId: 4, name: "Loan", yearEnd: [-19000, -15000, -11000, -7000] };

  it("gives the things no equity of their own and the loan one group line", () => {
    const { paths, groups } = ownedGroupPathsOf([shared, second], defaults, span, [loan]);
    expect(paths.map((p) => p.equityYearEnd)).to.deep.equal([null, null]);
    expect(paths.map((p) => p.shortYears)).to.deep.equal([null, null]);
    expect(groups).to.have.length(1);
    expect(groups[0]).to.deep.include({ names: "Hatchback and Cottage", memberIds: [12, 13] });
    expect(groups[0].loan).to.deep.equal({ accountId: 4, name: "Loan" });
  });

  it("reads each year's equity from the held first-year value, then the rates (#2617)", () => {
    const old = { ...shared, value_month: "2015-06" };
    const { groups } = ownedGroupPathsOf([old, { ...second, value_month: "2015-06" }], defaults, span, [loan]);
    expect(groups[0].valueYearEnd).to.deep.equal([120000, 120000, 120540, 121555.2]);
    expect(groups[0].equityYearEnd).to.deep.equal([101000, 105000, 109540, 114555.2]);
  });

  it("states the years the loan owes more than the group is worth", () => {
    const deep = { ...loan, yearEnd: [-130000, -125000, -110000, -90000] };
    const { groups } = ownedGroupPathsOf([shared, second], defaults, span, [deep]);
    expect(groups[0].shortYears).to.deep.equal({ from: 2026, to: 2027 });
  });

  it("leaves a thing alone on its loan with its own equity, and shares no group", () => {
    const { paths, groups } = ownedGroupPathsOf([shared, home], defaults, span, [loan]);
    expect(paths[0].equityYearEnd).to.deep.equal([1000, 2000, 3450, 5282.5]);
    expect(groups).to.deep.equal([]);
  });
});
});
