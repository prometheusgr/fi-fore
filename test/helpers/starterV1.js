// The flat starter list as 0.9.1 shipped it (#757): 30 spending rows under Expense, in seeding order,
// plus the four income children. Frozen: never derive it from src/, or a tree edit would move it too.
const V1_INCOME = ["Paycheck", "Interest", "Dividends", "Other Income"];

const V1_SPENDING = [
  "Automotive",
  "Child/Dependent",
  "Childcare",
  "Education",
  "Gasoline/Fuel",
  "Groceries",
  "Healthcare/Medical",
  "Home Maintenance",
  "Insurance",
  "Loans",
  "Mortgages",
  "Rent",
  "Taxes",
  "Telephone",
  "Utilities",
  "Charitable Giving",
  "Clothing/Shoes",
  "Dues & Subscriptions",
  "Electronics",
  "Entertainment",
  "Gifts",
  "Hobbies",
  "Home Improvement",
  "Online Services",
  "Personal Care",
  "Restaurants",
  "Travel",
  "Investments",
  "Retirement Contributions",
  "Savings",
];

module.exports = { V1_INCOME, V1_SPENDING };
