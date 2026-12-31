const { expect } = require("chai");
const {
  buildSampleHousehold,
} = require("../dist/services/sampleHousehold");
const { defaultBucketFor } = require("../dist/services/defaultCategoryBuckets");
const { homeLookupLinks, carLookupLinks } = require("../dist/services/ownedAssets");
const { pinTimezone } = require("./helpers/pinTimezone");

const TODAY = new Date(2026, 10, 20);

function monthOf(date) {
  return date.slice(0, 7);
}

function monthsAfter(month, count) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + count, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function occursIn(forecast, month) {
  if (forecast.endMonth && month > forecast.endMonth) return false;
  if (forecast.frequency === "monthly") return forecast.targetMonth <= month;
  if (forecast.frequency === "yearly") {
    const [ty, tm] = forecast.targetMonth.split("-").map(Number);
    const [y, m] = month.split("-").map(Number);
    return month >= forecast.targetMonth && (y * 12 + m - (ty * 12 + tm)) % 12 === 0;
  }
  return forecast.targetMonth === month;
}

function needsShareOfForecast(sample, month) {
  const due = sample.forecasts.filter((f) => occursIn(f, month));
  const income = due.filter((f) => f.amount > 0).reduce((s, f) => s + f.amount, 0);
  const needs = due
    .filter((f) => f.amount < 0 && defaultBucketFor(f.category) === "Needs")
    .reduce((s, f) => s - f.amount, 0);
  return needs / income;
}

describe("buildSampleHousehold", () => {
  pinTimezone("America/New_York");

  it("has checking, a credit card, savings, a brokerage and two loan accounts", () => {
    const sample = buildSampleHousehold(TODAY);
    const types = sample.accounts.map((a) => a.type).sort();
    expect(types).to.deep.equal(["cash", "cash", "credit", "credit", "credit", "investment"]);
    for (const account of sample.accounts) {
      expect(account.statements.length, account.name).to.be.greaterThan(0);
    }
  });

  it("marks two accounts as loans with rate and payment key", () => {
    const sample = buildSampleHousehold(TODAY);
    const loans = sample.accounts.filter((a) => a.loan);
    expect(loans).to.have.length(2);
    const home = loans.find((a) => a.name === "Home Loan");
    const car = loans.find((a) => a.name === "Car Loan");
    expect(home).to.exist;
    expect(car).to.exist;
    expect(home.loan.annualRate).to.be.greaterThan(0);
    expect(car.loan.annualRate).to.be.greaterThan(0);
    expect(home.loan.paymentForecastKey).to.equal("mortgage");
    expect(car.loan.paymentForecastKey).to.equal("car-loan");
  });

  it("includes owned assets linked to loan accounts", () => {
    const sample = buildSampleHousehold(TODAY);
    expect(sample.ownedAssets).to.have.length(2);
    const house = sample.ownedAssets.find((a) => a.kind === "home");
    const car = sample.ownedAssets.find((a) => a.kind === "car");
    expect(house).to.exist;
    expect(car).to.exist;
    expect(house.name).to.equal("Our house");
    expect(house.value).to.be.greaterThan(0);
    expect(house.loanAccount).to.equal("Home Loan");
    expect(car.name).to.equal("2022 Civic");
    expect(car.value).to.be.greaterThan(0);
    expect(car.loanAccount).to.equal("Car Loan");
  });

  it("gives the sample house an obviously fictional address and the Civic a make and model, so the lookup links show (#2742)", () => {
    const sample = buildSampleHousehold(TODAY);
    const house = sample.ownedAssets.find((a) => a.kind === "home");
    const car = sample.ownedAssets.find((a) => a.kind === "car");
    expect(house.address).to.equal("123 Sample Street, Springfield");
    expect(car.vehicleYear).to.equal("2022");
    expect(car.vehicleMake).to.equal("Honda");
    expect(car.vehicleModel).to.equal("Civic");
    expect(homeLookupLinks(house.address).map((l) => l.label)).to.deep.equal(["Zillow"]);
    expect(carLookupLinks({ year: car.vehicleYear, make: car.vehicleMake, model: car.vehicleModel }).map((l) => l.label)).to.deep.equal(["KBB", "Edmunds"]);
  });

  it("each statement equals the previous one plus the account's rows between, so Accounts shows no Off by (#2315)", () => {
    const sample = buildSampleHousehold(TODAY);
    for (const account of sample.accounts) {
      const rows = sample.transactions.filter((t) => t.account === account.name);
      for (let i = 1; i < account.statements.length; i++) {
        const [prev, next] = [account.statements[i - 1], account.statements[i]];
        const between = rows.filter((t) => t.date > prev.date && t.date <= next.date).reduce((sum, t) => sum + t.amount, 0);
        expect(next.balance, `${account.name} ${next.date}`).to.be.closeTo(prev.balance + between, 0.005);
      }
    }
  });

  it("links only fresh accounts: the stale one is imported, so its action is Import, never Sync now (#2313)", () => {
    const sample = buildSampleHousehold(TODAY);
    const stale = sample.accounts.find((a) => a.name === "Rainy Day Savings");
    expect(stale.link).to.equal(undefined);
    const linked = sample.accounts.filter((a) => a.link).map((a) => a.name);
    expect(linked).to.deep.equal(["Everyday Checking"]);
  });

  it("runs about four months of transactions up to the injected today", () => {
    const sample = buildSampleHousehold(TODAY);
    const dates = sample.transactions.map((t) => t.date).sort();
    expect(dates[0]).to.equal("2026-08-01");
    expect(dates[dates.length - 1] <= "2026-11-20").to.equal(true);
    const months = new Set(dates.map(monthOf));
    expect([...months]).to.deep.equal(["2026-08", "2026-09", "2026-10", "2026-11"]);
  });

  it("puts every category it uses in a Needs, Wants or Savings bucket", () => {
    const sample = buildSampleHousehold(TODAY);
    const spending = [
      ...sample.forecasts.filter((f) => f.amount < 0).map((f) => f.category),
      ...sample.transactions
        .filter((t) => t.amount < 0 && !t.transferKey)
        .map((t) => t.category),
    ];
    for (const category of spending) {
      expect(defaultBucketFor(category), category).to.be.oneOf(["Needs", "Wants", "Savings"]);
    }
    const buckets = new Set(spending.map(defaultBucketFor));
    expect([...buckets].sort()).to.deep.equal(["Needs", "Savings", "Wants"]);
  });

  it("has a car loan forecast that ends after the loan term", () => {
    const sample = buildSampleHousehold(TODAY);
    const carLoan = sample.forecasts.find((f) => f.key === "car-loan");
    expect(carLoan).to.exist;
    expect(carLoan.amount).to.be.below(0);
    expect(carLoan.endMonth).to.be.a("string");
  });

  it("plans monthly items plus yearly property tax and home insurance", () => {
    const sample = buildSampleHousehold(TODAY);
    expect(sample.forecasts.some((f) => f.frequency === "monthly")).to.equal(true);
    const yearly = sample.forecasts.filter((f) => f.frequency === "yearly");
    expect(yearly.map((f) => f.category).sort()).to.deep.equal(["Home Insurance", "Taxes"]);
    for (const f of yearly) expect(f.targetMonth > "2026-11", f.category).to.equal(true);
  });

  it("has a forecast month where Needs crosses the 50% standard", () => {
    const sample = buildSampleHousehold(TODAY);
    const months = Array.from({ length: 48 }, (_, i) => monthsAfter("2026-11", i));
    const shares = months.map((m) => needsShareOfForecast(sample, m));
    const hasAbove = shares.some((s) => s > 0.5);
    const hasBelow = shares.some((s) => s > 0 && s < 0.5);
    expect(hasAbove, "some month above 50%").to.equal(true);
    expect(hasBelow, "some month below 50%").to.equal(true);
  });

  it("leaves the last week unreconciled and everything before it reconciled", () => {
    const sample = buildSampleHousehold(TODAY);
    const lastWeek = sample.transactions.filter((t) => t.date > "2026-11-13");
    const earlier = sample.transactions.filter((t) => t.date <= "2026-11-13");
    expect(lastWeek.length).to.be.greaterThan(0);
    for (const t of lastWeek) {
      expect(t.reconciledAt, t.description).to.equal(null);
    }
    for (const t of earlier) {
      expect(t.reconciledAt, `${t.date} ${t.description}`).to.be.a("string");
    }
    const newest = lastWeek.map((t) => t.createdAt).sort().pop();
    const latestAction = earlier.map((t) => t.reconciledAt).sort().pop();
    expect(newest > latestAction).to.equal(true);
  });

  it("matches each reconciled transaction-forecast row to a forecast that exists", () => {
    const sample = buildSampleHousehold(TODAY);
    const keys = new Set(sample.forecasts.map((f) => f.key));
    const matched = sample.transactions.filter((t) => t.forecastKey);
    expect(matched.length).to.be.greaterThan(0);
    for (const t of matched) expect(keys.has(t.forecastKey), t.forecastKey).to.equal(true);
  });

  it("pairs each card payment as a transfer between two accounts", () => {
    const sample = buildSampleHousehold(TODAY);
    for (const transfer of sample.transfers) {
      const legs = sample.transactions.filter((t) => t.transferKey === transfer.key);
      expect(legs).to.have.length(2);
      expect(legs[0].amount + legs[1].amount).to.be.closeTo(0, 0.001);
    }
    expect(sample.transfers.length).to.be.greaterThan(0);
  });

  it("is deterministic for the same today", () => {
    expect(buildSampleHousehold(TODAY)).to.deep.equal(buildSampleHousehold(TODAY));
  });

  it("moves its dates with today", () => {
    const later = buildSampleHousehold(new Date(2027, 2, 10));
    const dates = later.transactions.map((t) => t.date).sort();
    expect(dates[0]).to.equal("2026-12-01");
    expect(dates[dates.length - 1] <= "2027-03-10").to.equal(true);
  });
});
