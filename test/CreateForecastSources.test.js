// Create Forecast buttons seed the shared forecast form with the transaction's date and account type (#491, #1564).

const { expect } = require("chai");

const ManualMatchControls = require("../dist/views/reconciliation/shared/ManualMatchControls");
const NeedsReviewSection = require("../dist/views/reconciliation/sections/NeedsReviewSection");
const CategoryViewSection = require("../dist/views/reconciliation/sections/CategoryViewSection");
const TransactionsView = require("../dist/views/TransactionsView");

describe("Create Forecast sources pass the transaction date", function () {
  it("includes the date in the button payload", function () {
    const button = ManualMatchControls.generateCreateForecastButton({
      transaction_id: 7,
      category: "Expense",
      amount: -12.5,
      description: "Ring",
      date: "2026-08-14",
      account_type: "Credit",
    });
    expect(button).to.include("2026-08-14");
    expect(button).to.include("&quot;account_type&quot;:&quot;Credit&quot;");
  });

  it("includes the date on Needs Review rows", function () {
    const section = NeedsReviewSection.generateNeedsReviewSection(
      [],
      [
        {
          transaction_id: 42,
          date: "2026-08-14",
          description: "Ring",
          amount: -12.5,
          category: "Expense",
          account: "Checking",
          account_type: "credit",
          is_matched: false,
        },
      ],
      "2026-10",
      [],
    );
    expect(section).to.include("2026-08-14");
    expect(section).to.include("&quot;account_type&quot;:&quot;credit&quot;");
  });

  it("includes the date on Categories section transaction rows", function () {
    const section = CategoryViewSection.generateCategoryViewSection(
      [
        {
          category: "Expense",
          forecasted_total: 0,
          actual_total: -12.5,
          variance: -12.5,
          variance_percent: 0,
          forecast_count: 0,
          transaction_count: 1,
          matched_count: 0,
          open_count: 1,
          transactions: [
            {
              transaction_id: 42,
              date: "2026-08-14",
              description: "Ring",
              amount: -12.5,
              category: "Expense",
              account: "Checking",
              account_type: "credit",
              status: "open",
              is_matched: false,
            },
          ],
          forecasts: [],
        },
      ],
      "2026-10",
      [],
    );
    expect(section).to.include("2026-08-14");
    expect(section).to.include("&quot;account_type&quot;:&quot;credit&quot;");
  });

  it("includes the date on the Transactions page", function () {
    const html = TransactionsView.generateTransactionsView(
      {
        transactions: [
          {
            id: 1,
            date: "2026-08-14",
            description: "Ring",
            amount: -12.5,
            category: "Expense",
            account: "Checking",
            account_type: "credit",
          },
        ],
        total: 1,
        statistics: {
          average: -12.5,
          largest: 0,
          smallest: -12.5,
          oldestDate: "2026-08-14",
          newestDate: "2026-08-14",
          positiveSum: 0,
          negativeSum: -12.5,
          positiveCount: 0,
          negativeCount: 1,
        },
        page: 1,
        pages: 1,
      },
      {},
      1,
      "date",
      "DESC",
      {
        rows: [
          {
            transaction: {
              transaction_id: 1, date: "2026-08-14", description: "Ring", amount: -12.5,
              category: "Expense", account: "Checking", account_type: "credit", is_matched: false,
            },
            status: { kind: "needs-review" },
            labels: { labels: [], inherited: false, planLabels: [], ownSet: false },
          },
        ],
      },
    );
    expect(html).to.include("&quot;date&quot;:&quot;2026-08-14&quot;");
    expect(html).to.include("&quot;account_type&quot;:&quot;credit&quot;");
  });
});
