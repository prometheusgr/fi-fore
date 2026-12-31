const { expect } = require("chai");

let TransactionsView;
try {
  TransactionsView = require("../dist/views/TransactionsView");
} catch {
  TransactionsView = require("../src/views/TransactionsView");
}

const { generateTransactionsView } = TransactionsView;

describe("TransactionsView", function () {
  // Create mock data for tests
  function createMockTransactionViewData(overrides = {}) {
    return {
      transactions: [
        {
          id: 1,
          date: "2025-01-15",
          description: "Test Transaction",
          amount: -100.5,
          category: "Groceries",
          account: "Checking",
        },
      ],
      total: 1,
      statistics: {
        average: -100.5,
        largest: 0,
        smallest: -100.5,
        oldestDate: "2025-01-15",
        newestDate: "2025-01-15",
        positiveSum: 0,
        negativeSum: -100.5,
        positiveCount: 0,
        negativeCount: 1,
      },
      page: 1,
      pages: 1,
      ...overrides,
    };
  }

  describe("Script Inclusion", function () {
    it("should include transactions.js script tag", function () {
      const mockData = createMockTransactionViewData();
      const filters = {};
      const page = 1;
      const sortBy = "date";
      const sortOrder = "DESC";

      const html = generateTransactionsView(
        mockData,
        filters,
        page,
        sortBy,
        sortOrder,
      );

      // Test that transactions.js is included
      expect(html).to.include('<script src="/transactions.js"></script>');
    });

    it("wires the filter bar through its controller, with no inline handlers (#915)", function () {
      const html = generateTransactionsView(
        createMockTransactionViewData(),
        {},
        1,
        "date",
        "DESC",
        {
          categories: [{ id: 1, name: "Groceries", path: "Groceries", parent_id: null }],
          accounts: [{ id: 1, name: "Checking", account_type: "cash" }],
        },
      );
      expect(html).to.include('<script src="/transactions-filters-controller.js"></script>');
      expect(html.match(/data-action="apply-filters"/g)).to.have.lengthOf(11);
      expect(html).not.to.include("applyFilters()");
      expect(html).not.to.include("clearFilters()");
    });

    it("escapes the description filter value", function () {
      const html = generateTransactionsView(createMockTransactionViewData(), { description: '"><b>x' }, 1, "date", "DESC");
      expect(html).not.to.include('"><b>x');
    });
  });

  describe("View Generation", function () {
    it("should generate valid HTML with all required sections", function () {
      const mockData = createMockTransactionViewData();
      const filters = {};
      const page = 1;
      const sortBy = "date";
      const sortOrder = "DESC";

      const html = generateTransactionsView(
        mockData,
        filters,
        page,
        sortBy,
        sortOrder,
      );

      // Test basic HTML structure
      expect(html).to.be.a("string");
      expect(html).to.include("Transactions");
      expect(html).to.include('id="txn-filter-form"');
      expect(html).not.to.include("Filter Transactions");
    });

    it("should include filter controls", function () {
      const mockData = createMockTransactionViewData();
      const filters = {};
      const categories = [
        { id: 1, name: "Groceries", path: "Groceries", parent_id: null },
      ];
      const accounts = [{ id: 1, name: "Checking", account_type: "cash" }];

      const html = generateTransactionsView(
        mockData,
        filters,
        1,
        "date",
        "DESC",
        { categories, accounts },
      );

      // Test filter controls exist
      expect(html).to.include('id="dateFrom"');
      expect(html).to.include('id="dateTo"');
      expect(html).to.include('id="category"');
      expect(html).to.include('id="account"');
    });

    it("lists Uncategorized in the category filter and marks it selected (#854)", function () {
      const UNCATEGORIZED = "__no_category__";
      const mockData = createMockTransactionViewData();
      const categories = [
        { id: 1, name: "Groceries", path: "Groceries", parent_id: null },
      ];

      const all = generateTransactionsView(mockData, {}, 1, "date", "DESC", {
        categories,
        accounts: [],
      });
      const picked = generateTransactionsView(
        mockData,
        { category: UNCATEGORIZED },
        1,
        "date",
        "DESC",
        { categories, accounts: [] },
      );

      const categorySelect = (html) =>
        html.match(/<select id="category"[\s\S]*?<\/select>/)[0];
      expect(categorySelect(all)).to.include(
        `<option value="${UNCATEGORIZED}">Uncategorized</option>`,
      );
      expect(categorySelect(all)).not.to.include(
        `<option value="${UNCATEGORIZED}" selected>`,
      );
      expect(categorySelect(picked)).to.include(
        `<option value="${UNCATEGORIZED}" selected>Uncategorized</option>`,
      );
    });

    it("lists exactly one all-categories choice in the category filter (#897)", function () {
      const categories = [
        { id: 1, name: "Groceries", path: "Groceries", parent_id: null },
      ];
      const html = generateTransactionsView(
        createMockTransactionViewData(),
        {},
        1,
        "date",
        "DESC",
        { categories, accounts: [] },
      );

      const select = html.match(/<select id="category"[\s\S]*?<\/select>/)[0];
      expect(select.match(/<option value="">/g)).to.have.lengthOf(1);
    });
  });

  describe("Filter groups and active-filter chips (#1451)", function () {
    const options = {
      categories: [{ id: 1, name: "Groceries", path: "Groceries", parent_id: null }],
      accounts: [{ id: 1, name: "Checking", account_type: "cash" }],
      ruleCategories: [{ id: 1, name: "Needs" }],
    };
    const render = (filters) => generateTransactionsView(createMockTransactionViewData(), filters, 1, "date", "DESC", options);
    const chipsOf = (html) => {
      const bar = /<div[^>]*data-testid="transaction-filter-chips"[\s\S]*?<\/div>/.exec(html);
      return bar ? bar[0] : null;
    };
    const chipLabels = (html) =>
      [...chipsOf(html).matchAll(/<button[^>]*data-action="remove-filter"[^>]*data-filter="([^"]+)"[^>]*aria-label="([^"]+)"/g)].map((m) => [m[1], m[2]]);

    it("groups the Filters panel by intent: Period, Account, Category, Amount (#2429)", function () {
      const html = render({});
      const legends = [...html.matchAll(/<fieldset class="filter-set"[^>]*>\s*<legend>([^<]+)<\/legend>/g)].map((m) => m[1]);
      expect(legends).to.deep.equal(["Period", "Account", "Category", "Amount"]);
      const between = (from, to) => html.slice(html.indexOf(`<legend>${from}</legend>`), to ? html.indexOf(`<legend>${to}</legend>`) : undefined);
      expect(between("Period", "Account")).to.include('id="dateFrom"').and.include('id="dateTo"');
      expect(between("Account", "Category")).to.include('id="account"').and.include('name="accountType"');
      expect(between("Category", "Amount")).to.include('id="category"').and.include('id="ruleCategory"');
      expect(between("Amount")).to.include('id="amountMin"').and.include('id="amountMax"');
    });

    it("names every filter control with a label, and the search box by its own name", function () {
      const html = render({});
      for (const id of ["dateFrom", "dateTo", "account", "category", "ruleCategory", "amountMin", "amountMax"]) {
        expect(html, id).to.match(new RegExp(`<label for="${id}">[^<]+</label>`));
        expect(html, `${id} is sent by the form under its own name`).to.match(new RegExp(`id="${id}" name="${id}"`));
      }
      expect(html).to.match(/<input type="search" id="txn-search" name="description"[^>]*aria-label="Search transactions"/);
    });

    it("shows no chips and no clear-all when no filter is active", function () {
      const html = render({});
      expect(chipsOf(html)).to.equal(null);
      expect(html).not.to.include('data-action="clear-filters"');
    });

    it("shows one removable chip per active filter, and a clear-all", function () {
      const html = render({
        dateFrom: "2026-01-01",
        dateTo: "2026-01-31",
        account: "Checking",
        accountType: ["cash", "credit"],
        category: "Groceries",
        ruleCategory: "Needs",
        description: "coffee",
        label: "Trip",
        amountMin: 5,
        amountMax: 50,
      });
      expect(chipLabels(html)).to.deep.equal([
        ["dateFrom", "Remove filter: From Jan 1, 2026"],
        ["dateTo", "Remove filter: To Jan 31, 2026"],
        ["account", "Remove filter: Account Checking"],
        ["accountTypes", "Remove filter: Account types Cash, Credit"],
        ["category", "Remove filter: Category Groceries"],
        ["ruleCategory", "Remove filter: Bucket Needs"],
        ["label", "Remove filter: Label Trip"],
        ["amountMin", "Remove filter: Min amount $5.00"],
        ["amountMax", "Remove filter: Max amount $50.00"],
      ]);
      expect(chipsOf(html)).to.match(/<button[^>]*class="btn btn-secondary btn-sm"[^>]*data-action="clear-filters"[^>]*>Clear all<\/button>/);
    });

    it("names the Uncategorized and No category choices in their chips", function () {
      const html = render({ category: "__no_category__", ruleCategory: "__uncategorized__" });
      expect(chipLabels(html).map(([, label]) => label)).to.deep.equal([
        "Remove filter: Category Uncategorized",
        "Remove filter: Bucket No category",
      ]);
    });

    it("shows no account-types chip when all three types are on", function () {
      const html = render({ accountType: ["cash", "credit", "investment"], label: "x" });
      expect(chipLabels(html).map(([filter]) => filter)).to.deep.equal(["label"]);
    });

    it("shows the drill-down filters a link carries, kept as hidden fields so other changes keep them", function () {
      const html = render({ categoryLeaf: ["Coffee", "Tea"], bucketAssumed: "Needs" });
      expect(chipLabels(html)).to.deep.equal([
        ["category", "Remove filter: Category Coffee, Tea"],
        ["bucketAssumed", "Remove filter: Assumed bucket Needs"],
      ]);
      expect(html).to.include('<input type="hidden" name="categoryLeaf" value="Coffee" data-hidden-filter="category" data-replaced-by="category">');
      expect(html).to.include('<input type="hidden" name="categoryLeaf" value="Tea" data-hidden-filter="category" data-replaced-by="category">');
      expect(html).to.include('<input type="hidden" name="bucketAssumed" value="Needs" data-hidden-filter="bucketAssumed" data-replaced-by="ruleCategory">');
    });

    it("shows a parent drill-down as one Category chip named for the parent", function () {
      const html = render({ category: "Food", categoryLeaf: ["Groceries", "Dining"] });
      expect(chipLabels(html)).to.deep.equal([["category", "Remove filter: Category Food"]]);
    });

    it("labels amounts as money and keeps a malformed date as typed", function () {
      const html = render({ amountMin: -50.5, dateFrom: "2026-13-40" });
      expect(chipLabels(html).map(([, label]) => label)).to.deep.equal([
        "Remove filter: From 2026-13-40",
        "Remove filter: Min amount -$50.50",
      ]);
    });

    it("carries an account id filter so another change keeps it exact, and drops it with the account chip", function () {
      const html = render({ accountId: 7, account: "Checking" });
      expect(chipLabels(html)).to.deep.equal([["account", "Remove filter: Account Checking"]]);
      expect(html).to.include('<input type="hidden" name="accountId" value="7" data-hidden-filter="account" data-replaced-by="account">');
    });

    it("shortens a long drill-down list in its chip", function () {
      const html = render({ categoryLeaf: ["A", "B", "C", "D", "E"] });
      expect(chipLabels(html)).to.deep.equal([["category", "Remove filter: Category A, B, C and 2 more"]]);
    });

    it("counts an account-types filter by the known types it leaves out, not the raw list length", function () {
      const html = render({ accountType: ["cash", "cash", "credit"] });
      expect(chipLabels(html)).to.deep.equal([["accountTypes", "Remove filter: Account types Cash, Credit"]]);
    });

    it("shows no chip for an amount that is not a number", function () {
      const html = render({ amountMin: Number.NaN, label: "x" });
      expect(chipLabels(html).map(([filter]) => filter)).to.deep.equal(["label"]);
      expect(html).not.to.include('value="NaN"');
    });

    it("shows no chip for the search box, which shows its own words (#2429)", function () {
      expect(chipsOf(render({ description: "coffee" }))).to.equal(null);
    });

    it("escapes chip text", function () {
      const html = render({ label: '"><b>x' });
      expect(chipsOf(html)).not.to.include("<b>x");
      expect(chipsOf(html)).to.include("&lt;b&gt;x");
    });

    it("styles the filter controls with the shared form input, without inline styles", function () {
      const filters = /<div id="txn-filter-panel"[\s\S]*?<\/fieldset>\s*<\/div>/.exec(render({}))[0];
      for (const id of ["dateFrom", "dateTo", "account", "category", "ruleCategory", "amountMin", "amountMax"]) {
        expect(filters, id).to.match(new RegExp(`id="${id}"[^>]*class="form-input"`));
      }
      expect(filters).not.to.include("style=");
    });
  });

  describe("Compact shared rows (#2428)", function () {
    const NO_LABELS = { labels: [], inherited: false, planLabels: [], ownSet: false };
    const pageRow = (id, date, overrides = {}) => ({
      transaction: {
        transaction_id: id, date, description: `Row ${id}`, amount: -10, category: "Groceries",
        account: "Checking", account_type: "cash", is_matched: false,
      },
      status: { kind: "needs-review" },
      labels: NO_LABELS,
      ...overrides,
    });
    const rowsHtml = (rows, sortBy = "date") => {
      const html = generateTransactionsView(createMockTransactionViewData({ total: rows.length }), {}, 1, sortBy, "DESC", {
        rows,
        thisMonth: "2025-02",
      });
      return html.slice(html.indexOf('id="transactions-data"'), html.indexOf('class="pagination-container"'));
    };
    const count = (html, needle) => html.split(needle).length - 1;

    it("loads the list's controllers and marks the lists they drive", function () {
      const html = generateTransactionsView(createMockTransactionViewData(), {}, 1, "date", "DESC", { rows: [pageRow(1, "2025-01-15")] });
      expect(html).to.include('<script src="/transactions-rows-controller.js"></script>');
      expect(html).to.include('<script src="/transaction-row-controller.js"></script>');
      expect(html).to.include('<div id="transactions-data" class="card txn-list-card" data-controller="transaction-rows">');
      expect(html).to.include('<ul class="txn-row-list" data-controller="transaction-row">');
    });

    it("heads the date-sorted list by month, naming this month and last month", function () {
      const card = rowsHtml([pageRow(1, "2025-02-03"), pageRow(2, "2025-01-30"), pageRow(3, "2024-11-02")]);
      const headings = [...card.matchAll(/data-testid="txn-month-heading">([\s\S]*?)<\/h3>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
      expect(headings).to.deep.equal(["This month · February 2025", "Last month · January 2025", "November 2024"]);
    });

    it("drops month headings when the list runs by anything but date", function () {
      expect(rowsHtml([pageRow(1, "2025-02-03"), pageRow(2, "2025-01-30")], "amount")).not.to.include('data-testid="txn-month-heading"');
    });

    it("keeps option lists out of the rows: each picker loads when its pencil opens", function () {
      const card = rowsHtml(Array.from({ length: 50 }, (_, i) => pageRow(i + 1, "2025-02-10")));
      expect(count(card, "<option")).to.equal(0);
    });

    it("wires every row control through data-action, with no inline handlers and a named ⋯", function () {
      const card = rowsHtml([pageRow(1, "2025-02-10")]);
      expect(card).not.to.match(/\son[a-z]+=/);
      expect(card).to.include('aria-label="Other actions for Row 1"');
    });

    it("pages through data-action buttons, marking the current page", function () {
      const html = generateTransactionsView(createMockTransactionViewData({ total: 120, pages: 3 }), {}, 2, "date", "DESC", { rows: [] });
      expect(html).to.include('data-action="txn-page" data-page="1"');
      expect(html).to.match(/data-page="2" aria-current="page">2</);
      expect(html).to.include('data-page="3">Next<');
      expect(html).not.to.include("loadTransactionsPage(");
    });

    it("sorts from the bar's Sort select, which the filter form sends (#2429)", function () {
      const html = generateTransactionsView(createMockTransactionViewData(), {}, 1, "amount", "ASC", { rows: [] });
      const form = html.slice(html.indexOf('<form id="txn-filter-form"'), html.indexOf("</form>"));
      expect(form).to.match(/<select name="sort"[^>]*aria-label="Sort"/);
      expect(form).to.include('<option value="amount:ASC" selected>');
    });

    it("opts the page out of the floating Back to Top button", function () {
      const html = generateTransactionsView(createMockTransactionViewData(), {}, 1, "date", "DESC", { rows: [] });
      expect(html).to.include("data-no-scroll-to-top");
    });

    it("sizes the ⋯ button from --target-min", function () {
      const html = generateTransactionsView(createMockTransactionViewData(), {}, 1, "date", "DESC", { rows: [] });
      expect(html).to.match(/\.txn-row-more \{[^}]*var\(--target-min\)/);
    });
  });
});

describe("TransactionsView bulk selection (#2727)", function () {
  const row = (id, description) => ({
    transaction: { transaction_id: id, id, date: "2026-03-05", description, amount: -10, category: "Home", account: "Checking", account_type: "checking" },
    labels: { labels: [], inherited: false, ownSet: false, planLabels: [] },
  });
  const data = (total) => ({ transactions: [], total, statistics: {}, page: 1, pages: Math.ceil(total / 2) });
  const render = (total) =>
    generateTransactionsView(data(total), {}, 1, "date", "DESC", { rows: [row(1, "Lumber"), row(2, "Paint")], thisMonth: "2026-03" });

  it("puts a named checkbox on every row", function () {
    const html = render(2);
    expect(html).to.include('data-action="txn-select-row"');
    expect(html).to.include('aria-label="Select Lumber"');
    expect(html).to.include('aria-label="Select Paint"');
  });

  it("holds a closed action bar with the label field and both actions", function () {
    const html = render(2);
    expect(html).to.match(/data-testid="txn-bulk-bar"[^>]*hidden/);
    expect(html).to.include('data-action="txn-bulk-add"');
    expect(html).to.include('data-action="txn-bulk-remove"');
    expect(html).to.include('data-testid="txn-bulk-label"');
  });

  it("carries the matching total for the all-matching offer", function () {
    expect(render(7)).to.include('data-total="7"');
  });

  it("uses no inline handlers on the selection controls", function () {
    const bar = render(2).match(/<div class="txn-select-all"[\s\S]*?data-testid="txn-bulk-error"[^>]*><\/div>/)[0];
    expect(bar).to.not.match(/\son[a-z]+=/);
  });
});
