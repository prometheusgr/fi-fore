// #2581: Month › Wants, Where it goes: the month's Wants by category, each with its top merchants and its change against the range's average.

const { expect } = require("chai");
const { whereWantsGo } = require("../dist/services/wantsWhereItGoes");
const { expenseParents } = require("../dist/utils/categoryParents");
const { WANTS_MERCHANTS_SHOWN } = require("../dist/models/MonthTrends");

const charge = (category, description, amount) => ({ category, description, amount });
const spend = (month, category, amount) => ({ month, category, bucket: "Wants", amount });

const FULL = ["2026-09", "2026-10", "2026-11"];

describe("whereWantsGo (#2581)", () => {
  it("lists the month's Wants categories largest first, with amount and share of Wants", () => {
    const result = whereWantsGo("2026-11", FULL, [
      charge("Hobbies", "Craft Supply Shop", 50),
      charge("Restaurants", "Corner Bistro", 100),
      charge("Restaurants", "Taco Window", 50),
    ], []);
    expect(result.total).to.equal(200);
    expect(result.categories.map((c) => [c.category, c.amount, c.share])).to.deep.equal([
      ["Restaurants", 150, 75],
      ["Hobbies", 50, 25],
    ]);
  });

  it("groups a vendor's charges that differ by month or reference as one merchant", () => {
    const result = whereWantsGo("2026-11", FULL, [
      charge("Media", "STREAMFLIX 4471902 NOV", 16),
      charge("Media", "STREAMFLIX 5582013 NOV", 4),
      charge("Media", "Book Nook", 10),
    ], []);
    expect(result.categories[0].merchants).to.deep.equal([
      { name: "STREAMFLIX", amount: 20, other: false },
      { name: "Book Nook", amount: 10, other: false },
    ]);
  });

  it(`shows the top ${5} merchants by amount and the rest as Other`, () => {
    expect(WANTS_MERCHANTS_SHOWN).to.equal(5);
    const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"];
    const charges = names.map((name, i) => charge("Restaurants", name, 70 - i * 10));
    const { merchants } = whereWantsGo("2026-11", FULL, charges, []).categories[0];
    expect(merchants.map((m) => [m.name, m.amount, m.other])).to.deep.equal([
      ["Alpha", 70, false],
      ["Bravo", 60, false],
      ["Charlie", 50, false],
      ["Delta", 40, false],
      ["Echo", 30, false],
      ["Other", 30, true],
    ]);
  });

  it("nets a refund into its merchant and leaves out a merchant that nets to nothing", () => {
    const result = whereWantsGo("2026-11", FULL, [
      charge("Clothing/Shoes", "Shoe Outlet", 120),
      charge("Clothing/Shoes", "Shoe Outlet", -20),
      charge("Clothing/Shoes", "Hat Shop", 30),
      charge("Clothing/Shoes", "Hat Shop", -30),
    ], []);
    expect(result.categories[0].amount).to.equal(100);
    expect(result.categories[0].merchants).to.deep.equal([{ name: "Shoe Outlet", amount: 100, other: false }]);
  });

  it("keeps the merchant lines adding up to the category when a refund comes from a merchant with no charge that month", () => {
    const { amount, merchants } = whereWantsGo("2026-11", FULL, [
      charge("Clothing/Shoes", "Shoe Outlet", 120),
      charge("Clothing/Shoes", "Hat Shop", -30),
    ], []).categories[0];
    expect(amount).to.equal(90);
    expect(merchants).to.deep.equal([
      { name: "Shoe Outlet", amount: 120, other: false },
      { name: "Refunds and other", amount: -30, other: true },
    ]);
  });

  it("names a charge with no description", () => {
    const { merchants } = whereWantsGo("2026-11", FULL, [charge("Hobbies", "", 25)], []).categories[0];
    expect(merchants).to.deep.equal([{ name: "No description", amount: 25, other: false }]);
  });

  it("compares each category with its average a month over the range's full months, amount and share", () => {
    const history = [
      spend("2026-09", "Restaurants", 120), spend("2026-09", "Hobbies", 80),
      spend("2026-10", "Restaurants", 120), spend("2026-10", "Hobbies", 80),
      spend("2026-11", "Restaurants", 150), spend("2026-11", "Hobbies", 50),
    ];
    const result = whereWantsGo("2026-11", FULL, [
      charge("Restaurants", "Corner Bistro", 150),
      charge("Hobbies", "Craft Supply Shop", 50),
    ], history);
    const restaurants = result.categories[0];
    expect(restaurants.average).to.equal(130);
    expect(restaurants.change).to.equal(20);
    expect(restaurants.averageShare).to.equal(65);
    expect(restaurants.shareChange).to.equal(10);
    expect(result.categories[1].change).to.equal(-20);
    expect(result.months).to.deep.equal(FULL);
  });

  it("reads only full months the range holds: a category new this month averages over them all", () => {
    const result = whereWantsGo("2026-11", FULL, [charge("Hobbies", "Craft Supply Shop", 90)], [spend("2026-11", "Hobbies", 90), spend("2026-08", "Hobbies", 900)]);
    expect(result.categories[0].average).to.equal(30);
    expect(result.categories[0].change).to.equal(60);
  });

  it("has no categories when the month has no Wants spending", () => {
    const result = whereWantsGo("2026-11", FULL, [], []);
    expect(result.total).to.equal(0);
    expect(result.categories).to.deep.equal([]);
  });
});

describe("whereWantsGo: grouped by parent category (#2697)", () => {
  const PARENTS = new Map([["Restaurants", "Food"], ["Food", "Food"], ["Hobbies", "Entertainment"], ["Media", "Entertainment"], ["Travel", "Travel"]]);
  const group = (result, name) => result.categories.find((c) => c.category === name);

  it("sums a parent's Wants children into one row, largest first, its children largest first under it", () => {
    const result = whereWantsGo("2026-11", FULL, [
      charge("Restaurants", "Corner Bistro", 737),
      charge("Food", "Market Stall", 71),
      charge("Hobbies", "Craft Supply Shop", 100),
      charge("Media", "Book Nook", 300),
      charge("Travel", "Airline", 500),
    ], [], PARENTS);
    expect(result.total).to.equal(1708);
    expect(result.categories.map((c) => [c.category, c.amount])).to.deep.equal([["Food", 808], ["Travel", 500], ["Entertainment", 400]]);
    const food = group(result, "Food");
    expect(food.children.map((c) => [c.category, c.amount])).to.deep.equal([["Restaurants", 737], ["Food", 71]]);
    expect(food.share).to.be.closeTo((808 / 1708) * 100, 1e-9);
    expect(food.children[0].share).to.be.closeTo((737 / 1708) * 100, 1e-9);
    expect(food.merchants).to.deep.equal([]);
    expect(food.children[1].merchants).to.deep.equal([{ name: "Market Stall", amount: 71, other: false }]);
  });

  it("keeps a category with no parent below Expense as a row of its own, with no children", () => {
    const result = whereWantsGo("2026-11", FULL, [charge("Travel", "Airline", 500)], [], PARENTS);
    expect(result.categories).to.have.length(1);
    expect(result.categories[0]).to.include({ category: "Travel", amount: 500 });
    expect(result.categories[0].children).to.deep.equal([]);
  });

  it("shows a parent with one Wants child as a group of one, so the hierarchy is visible", () => {
    const result = whereWantsGo("2026-11", FULL, [charge("Restaurants", "Corner Bistro", 50)], [], PARENTS);
    expect(result.categories[0].category).to.equal("Food");
    expect(result.categories[0].children.map((c) => c.category)).to.deep.equal(["Restaurants"]);
  });

  it("keeps charges filed only on the parent itself as a plain row, still against the parent's whole average", () => {
    const history = [spend("2026-09", "Restaurants", 200), spend("2026-10", "Restaurants", 200), spend("2026-11", "Food", 50)];
    const result = whereWantsGo("2026-11", FULL, [charge("Food", "Market Stall", 50)], history, PARENTS);
    expect(result.categories[0]).to.include({ category: "Food", amount: 50, average: 150, change: -100 });
    expect(result.categories[0].children).to.deep.equal([]);
  });

  it("averages a parent over every category under it, and each child over its own", () => {
    const history = [
      spend("2026-09", "Restaurants", 300), spend("2026-09", "Food", 30),
      spend("2026-10", "Restaurants", 300),
      spend("2026-11", "Restaurants", 600), spend("2026-11", "Food", 60),
    ];
    const result = whereWantsGo("2026-11", FULL, [charge("Restaurants", "Corner Bistro", 600), charge("Food", "Market Stall", 60)], history, PARENTS);
    const food = group(result, "Food");
    expect(food.average).to.equal(430);
    expect(food.change).to.equal(230);
    expect(food.children.find((c) => c.category === "Restaurants").average).to.equal(400);
  });

  it("reads every category as its own row when no hierarchy is given", () => {
    const result = whereWantsGo("2026-11", FULL, [charge("Restaurants", "Corner Bistro", 50), charge("Hobbies", "Craft", 20)], []);
    expect(result.categories.map((c) => [c.category, c.children.length])).to.deep.equal([["Restaurants", 0], ["Hobbies", 0]]);
  });
});

describe("expenseParents (#2697)", () => {
  const cat = (id, name, parent_id) => ({ id, name, parent_id });

  it("maps each category to its ancestor just below Income or Expense, and under any other top-level category to that one", () => {
    const parents = expenseParents([
      cat(1, "Expense", null),
      cat(2, "Food", 1),
      cat(3, "Restaurants", 2),
      cat(4, "Fast Food", 3),
      cat(5, "Travel", 1),
      cat(6, "Uncategorized", null),
      cat(7, "Fun", null),
      cat(8, "Games", 7),
    ]);
    expect(parents.get("Restaurants")).to.equal("Food");
    expect(parents.get("Fast Food")).to.equal("Food");
    expect(parents.get("Food")).to.equal("Food");
    expect(parents.get("Travel")).to.equal("Travel");
    expect(parents.get("Uncategorized")).to.equal("Uncategorized");
    expect(parents.get("Games")).to.equal("Fun");
  });

  it("reads Income or Expense as a root only at the top, in any capitals", () => {
    const parents = expenseParents([cat(1, "expense", null), cat(2, "Dining", 1), cat(4, "Income", 2), cat(5, "Takeout", 4)]);
    expect(parents.get("Dining")).to.equal("Dining");
    expect(parents.get("Income")).to.equal("Dining");
    expect(parents.get("Takeout")).to.equal("Dining");
  });
});
