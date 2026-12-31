// Renders Accounts (#2469) from raw accounts the way the route does: buildAccountsPage, then the view.
const { generateAccountsView } = require("../../dist/views/AccountsView");
const { buildAccountsPage } = require("../../dist/services/accountsPage");
const { toLocalDateString } = require("../../dist/utils/dateUtils");

function renderAccountsView({ accounts = [], balanceChecks = {}, historyRanges, nextCardPayments = [], loans = [], show = "all", q = "", today, ...view } = {}) {
  const page = buildAccountsPage({ accounts, balanceChecks, historyRanges, nextCardPayments, loans, show, q, today: today ?? toLocalDateString(new Date()) });
  return generateAccountsView({ page, ...view });
}

module.exports = { renderAccountsView };
