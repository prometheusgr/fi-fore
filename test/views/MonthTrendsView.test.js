// Month opens on the trends: the ratio by month, money and cash, the months side by side and the overview chart (#2432).

const { expect } = require("chai");
const { renderMonthTrendsPage, renderMonthTrendsBody } = require("../../dist/views/MonthTrendsView");
const { monthTrendsMarkdown } = require("../../dist/views/month/MonthTrendsMarkdown");
const { findVoiceBreaches } = require("../../dist/utils/voiceGuard");

const flows = (moneyIn, spent) => ({ moneyIn, spent, saved: moneyIn - spent, savingsRate: moneyIn ? ((moneyIn - spent) / moneyIn) * 100 : null });
const share = (bucket, amount, moneyIn) => ({ bucket, amount, share: moneyIn ? (amount / moneyIn) * 100 : null });
const split = (moneyIn, needs, wants) => [share("Needs", needs, moneyIn), share("Wants", wants, moneyIn), share("Savings", moneyIn - needs - wants, moneyIn)];

function trendMonth(month, kind, actual, plan, cashAtEnd) {
  return {
    month,
    kind,
    actual: actual && flows(...actual),
    plan: flows(...plan),
    split: { actual: actual ? split(actual[0], actual[1] - 400, 400) : null, plan: split(plan[0], plan[1] - 300, 300) },
    cashAtEnd,
  };
}

const MONTHS = [
  trendMonth("2026-09", "past", [5725, 3265], [5700, 3068], 13541),
  trendMonth("2026-10", "past", [5730, 3235], [5700, 3068], 15256),
  trendMonth("2026-11", "past", [5726, 3228], [5700, 3068], 17003),
  trendMonth("2026-12", "current", [2850, 2329], [5700, 3068], 18695),
  trendMonth("2027-01", "ahead", null, [5700, 3068], 20427),
];

const cat = (category, bucket, actuals, plan, extra = {}) => ({
  category,
  bucket,
  months: MONTHS.map((m, i) => ({ month: m.month, actual: m.kind === "ahead" ? null : actuals[i], plan })),
  steady: true,
  drift: null,
  action: null,
  ...extra,
});

const drift = (category, kind, average, plan) => ({ category, bucket: "Needs", kind, average, plan, gap: average - plan, monthsRunning: 3, since: "2026-09", months: [] });

const TRENDS = {
  range: 12,
  thisMonth: "2026-12",
  accountTypes: ["cash", "credit"],
  months: MONTHS,
  lines: [{ bucket: "Needs", line: 50 }, { bucket: "Wants", line: 30 }, { bucket: "Savings", line: 20 }],
  drift: [],
  categories: [
    cat("Groceries", "Needs", [708, 691, 723, 236], 620, { drift: drift("Groceries", "over", 707, 620), action: "update", planLineId: 11 }),
    cat("Home Mortgage", "Needs", [1650, 1650, 1650, 1650], 1650),
    cat("Clothing/Shoes", "Wants", [101, 119, 110, 0], 0, { drift: { ...drift("Clothing/Shoes", "unplanned", 110, 0), bucket: "Wants" }, action: "add" }),
    cat("Hobbies", "Wants", [20, 140, 60, 84], 0, { steady: false }),
  ],
  readings: [
    { kind: "spending", text: "Spending about $175 a month above plan since September, 3 months running.", amount: 175, monthsRunning: 3, since: "2026-09", month: null },
    { kind: "saved", text: "Savings steady at $2,484 a month, 43–44% of money in.", amount: 2484, monthsRunning: null, since: null, month: null },
    { kind: "moneyIn", text: "Money in steady at $5,727 a month.", amount: 5727, monthsRunning: null, since: null, month: null },
    { kind: "split", text: "Savings at 43% of money in, above the 20% line since September, 3 months running.", amount: 23, monthsRunning: 3, since: "2026-09", month: null },
    { kind: "cash", text: "Cash at month end goes from $18,695 in December to $20,427 in January.", amount: 1732, monthsRunning: null, since: null, month: "2027-01" },
  ],
};

TRENDS.groups = TRENDS.categories.map((category) => ({ ...category, children: [] }));

const merchant = (name, amount, other = false) => ({ name, amount, other });

TRENDS.wants = {
  month: "2026-11",
  months: ["2026-09", "2026-10", "2026-11"],
  total: 200,
  categories: [
    { category: "Restaurants", amount: 150, share: 75, average: 130, change: 20, averageShare: 65, shareChange: 10, merchants: [merchant("Corner Bistro", 100), merchant("Taco Window", 30), merchant("Other", 20, true)], children: [] },
    { category: "Hobbies", amount: 50, share: 25, average: 70, change: -20, averageShare: 35, shareChange: -10, merchants: [merchant("Craft Supply Shop", 50)], children: [] },
  ],
};

const PAGE = renderMonthTrendsPage({ trends: TRENDS, today: "2026-12-14" });

function section(html, testId) {
  const start = html.indexOf(`data-testid="${testId}"`);
  expect(start, testId).to.be.above(-1);
  return html.slice(start, html.indexOf("</section>", start));
}

function tableRow(html, attr) {
  const start = html.indexOf(attr);
  expect(start, attr).to.be.above(-1);
  return html.slice(start, html.indexOf("</tr>", start));
}

describe("MonthTrendsView (#2432)", () => {
  describe("the period row", () => {
    it("names this month with its relative words, no steppers or picker", () => {
      expect(PAGE).to.include('data-testid="period-label">December 2026<');
      expect(PAGE).to.include("This month · day 14 of 31");
      expect(PAGE).to.not.include('data-testid="period-prev"');
      expect(PAGE).to.not.include('data-action="open-month-picker"');
    });

    it("holds the one range control: 6, 12 or 24 months, the household's pick pressed, each saved by htmx", () => {
      const control = PAGE.slice(PAGE.indexOf('data-testid="month-range"'));
      for (const range of [6, 12, 24]) {
        expect(control).to.include(`hx-vals="{&quot;range&quot;:&quot;${range}&quot;}"`);
      }
      expect(control).to.include('hx-put="/api/month/range"');
      expect(control).to.match(/aria-pressed="true"[^>]*>12 months</);
      expect(control).to.match(/aria-pressed="false"[^>]*>6 months</);
    });

    it("holds account type checkboxes with Cash and Credit checked and Investment unchecked by default (#2698)", () => {
      const filter = PAGE.slice(PAGE.indexOf('data-testid="month-account-types"'));
      expect(filter).to.include('role="group"');
      expect(filter).to.include('aria-label="Account types"');
      expect(filter).to.match(/value="cash"[^>]*checked/);
      expect(filter).to.match(/value="credit"[^>]*checked/);
      expect(filter).to.include('value="investment"');
      expect(filter).to.not.match(/value="investment"[^>]*checked/);
      expect(filter).to.include('data-action="toggle-account-type"');
    });

    it("checks Investment when the household's trends include it", () => {
      const withInv = renderMonthTrendsPage({ trends: { ...TRENDS, accountTypes: ["cash", "credit", "investment"] }, today: "2026-12-14" });
      expect(withInv).to.match(/value="investment"[^>]*checked/);
    });

    it("says which account types the money words count (#2698)", () => {
      const definition = (html) => html.match(/data-testid="month-definition">([^<]*)</)[1];
      expect(definition(PAGE)).to.equal("Money in is income on cash and credit accounts. Spent is Needs and Wants on them, counted when the card is used. Saved is the difference. Transfers count in neither.");
      const everyType = renderMonthTrendsPage({ trends: { ...TRENDS, accountTypes: ["cash", "credit", "investment"] }, today: "2026-12-14" });
      expect(definition(everyType)).to.match(/^Money in is income on every account\. Spent is Needs and Wants on every account,/);
      const cashOnly = renderMonthTrendsPage({ trends: { ...TRENDS, accountTypes: ["cash"] }, today: "2026-12-14" });
      expect(definition(cashOnly)).to.match(/^Money in is income on cash accounts\. Spent is Needs and Wants on them,/);
    });

    it("keeps Print and Export Markdown under a ⋯ menu", () => {
      expect(PAGE).to.include('data-overflow-menu');
      expect(PAGE).to.include('aria-label="More for Trends"');
      expect(PAGE).to.include('data-action="print-month"');
      expect(PAGE).to.include('data-action="export-month-markdown"');
    });
  });

  it("states the money definition once on the page", () => {
    const definition = section(PAGE, "month-definition");
    expect(definition).to.include("Money in is income on cash and credit accounts");
    expect(PAGE.split('data-testid="month-definition"')).to.have.length(2);
  });

  describe("the ratio trend", () => {
    const ratio = section(PAGE, "month-ratio-trend");

    it("reads the bucket furthest from its line in one sentence", () => {
      expect(ratio).to.include("Savings at 43% of money in, above the 20% line since September, 3 months running.");
    });

    it("draws a bar per month, past from actuals and this month on from the plan, against the 50/30/20 lines", () => {
      expect(ratio.match(/data-testid="month-ratio-row"/g)).to.have.length(5);
      expect(ratio).to.match(/data-month="2027-01"[^>]*class="month-ratio-row is-forecast"|class="month-ratio-row is-forecast"[^>]*data-month="2027-01"/);
      expect(ratio).to.include('data-testid="month-ratio-line"');
      expect(ratio).to.include("50% line");
      expect(ratio).to.include("80% line");
    });

    it("links How it adds up to this month's breakdown", () => {
      expect(ratio).to.include('href="/api/month/mix?month=2026-12"');
      expect(ratio).to.include("How it adds up");
    });
  });

  describe("money and cash", () => {
    it("gives money in, spent and saved each its sentence and its months against the plan", () => {
      const money = section(PAGE, "month-money-trend");
      expect(money).to.include("Money in steady at $5,727 a month.");
      expect(money).to.include("Spending about $175 a month above plan since September, 3 months running.");
      expect(money).to.include("Savings steady at $2,484 a month, 43–44% of money in.");
      expect(money.match(/<svg class="month-spark/g)).to.have.length(3);
    });

    it("links Spent to this month's unplanned rows, and only Spent (#2492)", () => {
      const money = section(PAGE, "month-money-trend");
      expect(money).to.include('data-testid="month-unplanned-link"');
      expect(money).to.include('href="/api/transactions?unplanned=1&amp;month=2026-12"');
      expect(money).to.include("Unplanned this month ›");
      expect(money.match(/month-unplanned-link/g)).to.have.length(1);
      expect(money.indexOf("month-unplanned-link")).to.be.greaterThan(money.indexOf('data-testid="month-flow-spent"'));
      expect(money.indexOf("month-unplanned-link")).to.be.lessThan(money.indexOf('data-testid="month-flow-saved"'));
    });

    it("gives cash at month end its sentence", () => {
      const cash = section(PAGE, "month-cash-trend");
      expect(cash).to.include("Cash at month end goes from $18,695 in December to $20,427 in January.");
      expect(cash).to.include("<svg class=\"month-spark");
    });
  });

  describe("the months side by side", () => {
    const table = section(PAGE, "month-side-by-side");

    it("runs the months as columns, this month as so far / plan, months ahead in the plan style", () => {
      expect(table).to.include("so far / plan");
      expect(table).to.include("Next month");
      const spent = tableRow(table, 'data-line="spent"');
      expect(spent).to.include("$2,329");
      expect(spent).to.include("/ $3,068");
      expect(spent).to.match(/class="[^"]*is-forecast[^"]*"[^>]*>\$3,068</);
    });

    it("pins the row's name while the months scroll inside their own frame", () => {
      expect(table).to.include('class="month-table-frame"');
      expect(table).to.include('role="region"');
      expect(table).to.include('scope="row"');
    });

    it("marks a month over its plan in words and a sign, never colour alone", () => {
      const groceries = tableRow(table, 'data-category="Groceries"');
      expect(groceries).to.include("is-over");
      expect(groceries).to.include("▲");
      expect(groceries).to.include("$88 over plan");
    });

    it("links Update plan to the line's dialog on Plan items (#2464), and posts Add to plan by htmx", () => {
      const groceries = tableRow(table, 'data-category="Groceries"');
      expect(groceries).to.include("Update plan to $707");
      expect(groceries).to.include('href="/api/forecasts?month=2026-12&amp;show=off-plan&amp;update=11&amp;back=month"');
      expect(groceries).to.include('hx-push-url="true"');
      expect(groceries).to.not.include("hx-post");
      const clothing = tableRow(table, 'data-category="Clothing/Shoes"');
      expect(clothing).to.include("Add to plan at $110");
      expect(clothing).to.include('hx-post="/api/month/plan-line"');
      expect(clothing).to.include('hx-vals="{&quot;category&quot;:&quot;Clothing/Shoes&quot;}"');
      expect(tableRow(table, 'data-category="Home Mortgage"')).to.not.include("hx-post");
    });

    it("says steady or varies beside a sparkline", () => {
      expect(tableRow(table, 'data-category="Home Mortgage"')).to.include(">steady<");
      expect(tableRow(table, 'data-category="Hobbies"')).to.include(">varies<");
      expect(tableRow(table, 'data-category="Hobbies"')).to.include('<svg class="month-spark');
    });

    it("heads Needs and Wants with their share of money in against their line", () => {
      expect(table).to.include("Needs");
      expect(table).to.include("line 50%");
      expect(table).to.include("line 30%");
    });
  });

  describe("the overview chart", () => {
    const chart = section(PAGE, "month-overview-chart");

    it("draws money in, Needs, Wants, saved and cash at month end per month from the same trends", () => {
      expect(chart).to.include('data-testid="month-overview-canvas"');
      expect(chart).to.include("data-months=");
      expect(chart).to.include("data-needs=");
      expect(chart).to.include("data-cash=");
      expect(chart).to.include('data-current-index="3"');
    });

    it("names its series in one line under the heading instead of a separate colour key", () => {
      expect(chart).to.include('data-testid="month-overview-key"');
      expect(chart).to.not.include("Color Key");
    });

    it("links to the year's page for the plan month by month (#2485)", () => {
      expect(chart).to.include('href="/years?year=2026"');
    });
  });

  it("wires every control through the controller, with no inline handlers", () => {
    expect(PAGE).to.include('data-controller="month-trends"');
    const shell = require("fs").readFileSync(require("path").join(__dirname, "../../public/index.html"), "utf8");
    expect(shell).to.include('src="/month-trends-controller.js"');
    expect(PAGE).to.not.match(/\son(click|change|submit)=/);
  });

  it("shows a status line after a plan change, focused for screen readers", () => {
    const body = renderMonthTrendsBody({ trends: TRENDS, today: "2026-12-14", status: "Groceries now planned at $707 a month.", statusCategory: "Groceries" });
    expect(body).to.include('id="month-trends-body"');
    expect(body).to.include('data-testid="month-status"');
    expect(body).to.include("Groceries now planned at $707 a month.");
    expect(body).to.include('href="/api/forecasts?category=Groceries"');
  });

  describe("Wants, Where it goes (#2581)", () => {
    const wants = section(PAGE, "month-wants");

    it("names the last full month and its Wants total in one sentence", () => {
      expect(wants).to.include("Where it goes");
      expect(wants).to.include("Wants in November 2026 came to $200 across 2 categories.");
    });

    it("lists categories largest first with amount and share of Wants, each linked to its charges", () => {
      const names = [...wants.matchAll(/data-testid="month-wants-category" data-category="([^"]+)"/g)].map((m) => m[1]);
      expect(names).to.deep.equal(["Restaurants", "Hobbies"]);
      expect(wants).to.include("$150");
      expect(wants).to.include("75% of Wants");
      expect(wants).to.include('href="/api/transactions?categoryLeaf=Restaurants&amp;dateFrom=2026-11-01&amp;dateTo=2026-11-30"');
    });

    it("lists each category's merchants with the rest as Other", () => {
      const restaurants = wants.slice(wants.indexOf('data-category="Restaurants"'), wants.indexOf('data-category="Hobbies"'));
      const merchants = [...restaurants.matchAll(/class="month-wants-merchant(?: is-other)?"><span>([^<]+)<\/span><span class="month-wants-amount">([^<]+)</g)].map((m) => [m[1], m[2]]);
      expect(merchants).to.deep.equal([["Corner Bistro", "$100"], ["Taco Window", "$30"], ["Other", "$20"]]);
    });

    it("states each category's change against the range's average as a fact, and a share that grew by how much", () => {
      expect(wants).to.include("$20 above its average of $130 a month, September to November; share up 10 points.");
      expect(wants).to.include("$20 below its average of $70 a month, September to November; share down 10 points.");
    });

    it("leaves out a share change under a point", () => {
      const nudged = { ...TRENDS.wants, categories: [{ ...TRENDS.wants.categories[0], shareChange: 0.6 }] };
      const page = renderMonthTrendsPage({ trends: { ...TRENDS, wants: nudged }, today: "2026-12-14" });
      expect(section(page, "month-wants")).to.include("$20 above its average of $130 a month, September to November.");
    });

    it("exports Where it goes with the Markdown", () => {
      const markdown = monthTrendsMarkdown(TRENDS);
      expect(markdown).to.include("## Wants · Where it goes, November 2026");
      expect(markdown).to.include("- Restaurants $150, 75% of Wants. $20 above its average of $130 a month, September to November; share up 10 points.");
      expect(markdown).to.include("  - Corner Bistro $100");
      expect(markdown).to.include("  - Other $20");
    });

    it("escapes Markdown in a merchant's name in the export", () => {
      const odd = { ...TRENDS.wants, categories: [{ ...TRENDS.wants.categories[0], merchants: [merchant("*SQ [CAFE](x) #1", 150)] }] };
      expect(monthTrendsMarkdown({ ...TRENDS, wants: odd })).to.include("  - \\*SQ \\[CAFE\\](x) \\#1 $150");
    });

    it("says nothing of a change with one full month to average", () => {
      const one = renderMonthTrendsPage({ trends: { ...TRENDS, wants: { ...TRENDS.wants, months: ["2026-11"] } }, today: "2026-12-14" });
      expect(section(one, "month-wants")).to.not.include("average");
    });

    describe("grouped by parent category (#2697)", () => {
      const leaf = (category, amount, share, merchants) => ({ category, amount, share, average: amount, change: 0, averageShare: share, shareChange: 0, merchants, children: [] });
      const FOOD = {
        category: "Food", amount: 160, share: 80, average: 140, change: 20, averageShare: 70, shareChange: 10, merchants: [],
        children: [leaf("Restaurants", 150, 75, [merchant("Corner Bistro", 150)]), leaf("Food", 10, 5, [merchant("Market Stall", 10)])],
      };
      const GROUPED = { ...TRENDS.wants, categories: [FOOD, leaf("Hobbies", 40, 20, [merchant("Craft Supply Shop", 40)])] };
      const grouped = section(renderMonthTrendsPage({ trends: { ...TRENDS, wants: GROUPED }, today: "2026-12-14" }), "month-wants");

      it("shows a parent as one closed disclosure with its total, share and change, its children inside", () => {
        const food = grouped.slice(grouped.indexOf('data-category="Food"'), grouped.indexOf('data-category="Hobbies"'));
        expect(food).to.match(/<details class="month-wants-group" data-testid="month-wants-group">\s*<summary/);
        expect(food).to.not.match(/<details[^>]*\bopen\b/);
        const summary = food.slice(food.indexOf("<summary"), food.indexOf("</summary>"));
        expect(summary).to.include("Food");
        expect(summary).to.include("$160");
        expect(summary).to.include("80% of Wants");
        expect(summary).to.include("$20 above its average of $140 a month");
        expect(summary).to.not.include("<a ");
        const children = food.slice(food.indexOf("</summary>"));
        const names = [...children.matchAll(/data-testid="month-wants-child" data-category="([^"]+)"/g)].map((m) => m[1]);
        expect(names).to.deep.equal(["Restaurants", "Food"]);
        expect(children).to.include('href="/api/transactions?categoryLeaf=Restaurants&amp;');
        expect(children).to.include('href="/api/transactions?categoryLeaf=Food&amp;');
        expect(children).to.include("Market Stall");
      });

      it("renders a category with no children as before, with no disclosure", () => {
        const hobbies = grouped.slice(grouped.indexOf('data-category="Hobbies"'));
        expect(hobbies).to.not.include("<details");
        expect(hobbies).to.include('href="/api/transactions?categoryLeaf=Hobbies&amp;');
      });

      it("counts the rows shown in the sentence", () => {
        expect(grouped).to.include("Wants in November 2026 came to $200 across 2 categories.");
      });

      it("nests the children under their parent in the Markdown export", () => {
        const markdown = monthTrendsMarkdown({ ...TRENDS, wants: GROUPED });
        expect(markdown).to.include("- Food $160, 80% of Wants. $20 above its average of $140 a month, September to November; share up 10 points.\n  - Restaurants $150, 75% of Wants. Same as its average of $150 a month, September to November.\n    - Corner Bistro $150\n  - Food $10, 5% of Wants.");
        expect(markdown).to.include("    - Market Stall $10\n- Hobbies $40, 20% of Wants.");
      });
    });

    it("says so when the month had no Wants, and leaves the card out with no budget rule", () => {
      const none = renderMonthTrendsPage({ trends: { ...TRENDS, wants: { ...TRENDS.wants, total: 0, categories: [] } }, today: "2026-12-14" });
      expect(section(none, "month-wants")).to.include("No Wants spending in November 2026.");
      const noRule = renderMonthTrendsPage({ trends: { ...TRENDS, wants: null }, today: "2026-12-14" });
      expect(noRule).to.not.include('data-testid="month-wants"');
    });
  });

  it("says what to do next when there are no months to show", () => {
    const empty = renderMonthTrendsPage({ trends: { ...TRENDS, months: MONTHS.map((m) => ({ ...m, actual: null, plan: flows(0, 0), cashAtEnd: null })), categories: [], groups: [], readings: [] }, today: "2026-12-14" });
    expect(empty).to.include('data-testid="empty-state"');
    expect(empty).to.include("Import transactions to see your months side by side.");
    expect(empty).to.match(/data-testid="empty-state-action"[^>]*>Import</);
  });

  it("writes in the app's voice", () => {
    const text = PAGE.replace(/<[^>]+>/g, " ");
    expect(findVoiceBreaches(text)).to.deep.equal([]);
  });
});

describe("monthTrendsMarkdown (#2432)", () => {
  const markdown = monthTrendsMarkdown(TRENDS);

  it("heads the export with the month and range, then each reading", () => {
    expect(markdown).to.match(/^# Trends, December 2026 \(12 months\)/);
    expect(markdown).to.include("- Spending about $175 a month above plan since September, 3 months running.");
  });

  it("writes the months side by side as a table, this month as so far / plan", () => {
    expect(markdown).to.include("| Line | Sep 2026 | Oct 2026 | Nov 2026 | Dec 2026 (so far / plan) | Jan 2027 (plan) |");
    expect(markdown).to.include("| Spent | $3,265 | $3,235 | $3,228 | $2,329 / $3,068 | $3,068 |");
    expect(markdown).to.include("| Groceries | $708 | $691 | $723 | $236 / $620 | $620 |");
  });
});

describe("category trends grouped under their parent (#2767)", () => {
  const dining = cat("Dining", "Wants", [180, 190, 170, 80], 100);
  const coffee = cat("Coffee", "Wants", [90, 90, 90, 40], 50, { drift: { ...drift("Coffee", "over", 90, 50), bucket: "Wants" }, action: "update", planLineId: 12 });
  const food = {
    ...cat("Food", "Wants", [270, 280, 260, 120], 150, { drift: { ...drift("Food", "over", 270, 150), bucket: "Wants", monthsRunning: 3 } }),
    children: [dining, coffee],
  };
  const grouped = { ...TRENDS, categories: [dining, coffee, TRENDS.categories[3]], groups: [food, { ...TRENDS.groups[3] }] };
  const page = renderMonthTrendsPage({ trends: grouped, today: "2026-12-14" });
  const table = section(page, "month-side-by-side");

  it("shows the parent with its rolled-up months and a closed toggle that names its categories", () => {
    const row = tableRow(table, 'data-group="Food"');
    expect(row).to.include("$270");
    expect(row).to.include('aria-expanded="false"');
    expect(row).to.include('data-action="toggle-category-group"');
    expect(row).to.include("Food, 2 categories");
  });

  it("holds each child in a hidden row under the parent, with its own plan-line action", () => {
    const child = tableRow(table, 'data-category="Coffee"');
    expect(child).to.include('data-parent="Food"');
    expect(child).to.include('data-parent="Food" hidden>');
    expect(child).to.include("Update plan to $90");
    expect(table.indexOf('data-group="Food"')).to.be.below(table.indexOf('data-category="Dining"'));
    expect(table.indexOf('data-category="Dining"')).to.be.below(table.indexOf('data-category="Hobbies"'));
  });

  it("says on the parent that the group is off plan, so a closed group still shows it", () => {
    expect(tableRow(table, 'data-group="Food"')).to.include("Over plan 3 months running");
  });

  it("renders a lone category as a plain row with no toggle", () => {
    const row = tableRow(table, 'data-category="Hobbies"');
    expect(row).to.not.include("toggle-category-group");
    expect(row).to.not.include("data-parent");
  });

  it("nests the children under their parent in the Markdown export", () => {
    const markdown = monthTrendsMarkdown(grouped);
    const lines = markdown.split("\n");
    const at = (name) => lines.findIndex((line) => line.startsWith(`| ${name} |`));
    expect(lines[at("Food")]).to.include("| $270 |");
    expect(lines[at("Food") + 1]).to.match(/^\| ↳ Dining \|/);
    expect(lines[at("Food") + 2]).to.match(/^\| ↳ Coffee \|/);
    expect(markdown).to.not.match(/^\| Dining \|/m);
    expect(lines[at("Hobbies")]).to.not.include("↳");
  });
});
