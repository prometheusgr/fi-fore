import { Router, Request, Response } from "express";
import { servicesFor, databaseFor } from "../core/requestServices";
import { UNCATEGORIZED_CATEGORY } from "../models/Category";
import { toSortUrl } from "../models/CategoriesPage";
import { generateTransactionsView } from "../views/TransactionsView";
import { transactionsPageRows } from "./transactionsPageRows";
import { loadTransactionsRange } from "./transactionsRange";
import { isShowGroup } from "../models/TransactionStatus";
import { generateAccountsView } from "../views/AccountsView";
import { isAccountShow } from "../models/AccountsPage";
import { success } from "../utils/apiResponse";
import { ValidationError } from "../errors/AppError";
import {
  isValidMonth,
  parseOptionalPositiveInt,
  paramString,
  queryEnum,
  queryInt,
  queryString,
  queryStrings,
} from "../utils/validation";
import { parseAccountTypes } from "../utils/queryUtils";
import { getMonthEndDate, getMonthStartDate } from "../utils/dateUtils";
import { householdMonth, householdToday } from "../core/householdToday";

const router = Router();

const DEFAULT_TRANSACTIONS_PAGE_SIZE = 50;
// Bounds one page's rows so ?limit=10000000 can't load the whole table on a low-end machine.
export const MAX_TRANSACTIONS_PAGE_SIZE = 500;

function dropUnsetFilters<T extends Record<string, unknown>>(filters: T): T {
  for (const key of Object.keys(filters)) if (filters[key] === undefined) delete filters[key];
  return filters;
}

// Month's trends page (#2432) replaced the Overview, Monthly Dashboard and Monthly Summary; old links land there.
for (const path of ["/dashboard", "/monthly-dashboard", "/monthly-summary"]) {
  router.get(path, (_req: Request, res: Response) => res.redirect("/api/month"));
}

// Monthly Detail became a Transactions filter on the month and category (#2431); old links land there.
router.get("/monthly-detail", async (req: Request, res: Response) => {
  const month = isValidMonth(req.query.month) ? req.query.month : await householdMonth(req);
  const params = new URLSearchParams({ dateFrom: getMonthStartDate(month), dateTo: getMonthEndDate(month) });
  const category = queryString(req.query.category);
  if (category) params.set("category", category);
  res.redirect(`/api/transactions?${params.toString()}`);
});

// The rows behind the Overview's typical unplanned figure, for the month and account types the link carries (#1483, #1794).
function unplannedTransactionIds(req: Request, month: string, accountType: string[] | undefined): Promise<number[]> {
  const accountTypes = parseAccountTypes(accountType);
  return servicesFor(req)
    .get("typicalUnplannedService")
    .getUnplannedTransactionIds(month, accountTypes);
}

// The charges behind one part of the Days reading of unplanned recurring charges (#1469).
async function recurringChargeIds(req: Request, categories: string[]): Promise<number[]> {
  return servicesFor(req).get("recurringProposalService").unplannedChargeIds(categories, await householdMonth(req));
}

// The bar's Sort select sends one value; older links send the two halves.
function parseSort(query: Request["query"]): { sortBy: string; sortOrder: "ASC" | "DESC" } {
  const [by, order] = (queryString(query.sort) ?? "").split(":");
  return {
    sortBy: by || (queryString(query.sortBy) ?? "date"),
    sortOrder: queryEnum(order || query.sortOrder, ["ASC", "DESC"] as const, "DESC"),
  };
}

// Two id filters narrow together, so every chip on screen holds for every row.
function withinEarlierIds(ids: number[], earlier: unknown): number[] {
  if (!Array.isArray(earlier)) return ids;
  const kept = new Set(earlier as number[]);
  return ids.filter((id) => kept.has(id));
}

type ListFilters = Record<string, string | string[] | number | number[] | undefined>;

// Record type: the service and view filter types still differ.
async function readListFilters(req: Request): Promise<ListFilters> {
  const filters: ListFilters = {};
  filters.dateFrom = queryString(req.query.dateFrom);
  filters.dateTo = queryString(req.query.dateTo);
  filters.category = queryString(req.query.category);
  // Leaf categories from a dashboard drill-down.
  const categoryLeaf = queryStrings(req.query.categoryLeaf);
  if (categoryLeaf.length > 0) filters.categoryLeaf = categoryLeaf;
  filters.ruleCategory = queryString(req.query.ruleCategory);

  // Rows behind a ratio view's assumed line (#758)
  if (typeof req.query.bucketAssumed === "string" && req.query.bucketAssumed !== "") {
    filters.bucketAssumed = req.query.bucketAssumed;
  }

  filters.account = queryString(req.query.account);
  const accountId = Number(req.query.accountId);
  // An id that names no account would narrow to nothing with no chip to undo it.
  if (Number.isInteger(accountId) && accountId > 0 && (await servicesFor(req).get("accountService").getAccountById(accountId))) {
    filters.accountId = accountId;
  }
  const accountType = queryStrings(req.query.accountType);
  if (accountType.length > 0) filters.accountType = accountType;
  filters.description = queryString(req.query.description);
  filters.label = queryString(req.query.label);
  const amountMin = Number.parseFloat(queryString(req.query.amountMin) ?? "");
  if (Number.isFinite(amountMin)) filters.amountMin = amountMin;
  const amountMax = Number.parseFloat(queryString(req.query.amountMax) ?? "");
  if (Number.isFinite(amountMax)) filters.amountMax = amountMax;

  if (req.query.unplanned === "1") {
    filters.unplanned = "1";
    filters.unplannedMonth = isValidMonth(req.query.month) ? req.query.month : await householdMonth(req);
    filters.transactionIds = await unplannedTransactionIds(req, filters.unplannedMonth, accountType.length > 0 ? accountType : undefined);
  }

  const recurring = queryStrings(req.query.recurring);
  if (recurring.length > 0) {
    filters.recurring = recurring;
    filters.transactionIds = withinEarlierIds(await recurringChargeIds(req, recurring), filters.transactionIds);
  }

  dropUnsetFilters(filters);
  return filters;
}

/** Every id the list's filters keep, so a bulk action can take "all N matching" past one page (#2727). */
router.get("/transactions/ids", async (req: Request, res: Response) => {
  const show = isShowGroup(req.query.show) ? req.query.show : undefined;
  const filters = await readListFilters(req);
  const shown = show ? (await loadTransactionsRange(req, filters, show)).shownIds : undefined;
  const ids = shown ?? (await servicesFor(req).get("transactionService").getRangeRows(filters)).map((row) => row.id);
  success(res, { ids });
});

/** Transactions grid route - shows filterable/sortable transactions table */
router.get("/transactions", async (req: Request, res: Response) => {
  // The repeat-merchant list (#769) is Categories' To sort now (#2480); old links land there over the same days.
  if (queryString(req.query.viewMode) === "merchants" && req.query.category === UNCATEGORIZED_CATEGORY) {
    res.redirect(toSortUrl({ importedFrom: queryString(req.query.dateFrom), importedTo: queryString(req.query.dateTo) }));
    return;
  }
  const service = servicesFor(req).get("transactionService");
  const categoryService = servicesFor(req).get("categoryService");
  const accountService = servicesFor(req).get("accountService");
  const budgetRuleService =
    servicesFor(req).get("budgetRuleService");
  const categoryRuleService =
    servicesFor(req).get("categoryRuleService");
  // Parse query parameters with defaults
  const page = queryInt(req.query.page, 1, 1);
  const limit = queryInt(req.query.limit, DEFAULT_TRANSACTIONS_PAGE_SIZE, 1, MAX_TRANSACTIONS_PAGE_SIZE);
  const { sortBy, sortOrder } = parseSort(req.query);
  const show = isShowGroup(req.query.show) ? req.query.show : undefined;

  const filters = await readListFilters(req);
  const offset = (page - 1) * limit;
  const range = await loadTransactionsRange(req, filters, show);
  if (range?.shownIds) filters.transactionIds = range.shownIds;

  const [result, categories, accounts, activeRule, uncategorized, scenarios] =
    await Promise.all([
      service.getAllTransactions({
        limit,
        offset,
        sortBy,
        sortOrder,
        filters,
      }),
      categoryService.getAllCategories({ usage: true }),
      accountService.getAllAccounts(),
      budgetRuleService.getActiveBudgetRule(),
      categoryRuleService.uncategorizedCount(),
      servicesFor(req).get("scenarioService").getAllScenarios(),
    ]);

  // Extract rule categories from active budget rule
  const ruleCategories = activeRule?.categories || [];

  const highlight = parseOptionalPositiveInt(req.query.highlight) ?? undefined;
  const [rows, allLabels, thisMonth] = await Promise.all([
    transactionsPageRows(req, result.transactions, highlight, range?.statuses),
    servicesFor(req).get("labelService").listLabels(),
    householdMonth(req),
  ]);

  // The filter bar picks accounts by name, so an id filter shows as its account's name.
  const accountName = accounts.find((account) => account.id === filters.accountId)?.name;

  // Generate HTML using the dedicated view component
  const html = generateTransactionsView(
    result,
    accountName ? { ...filters, account: accountName } : filters,
    page,
    sortBy,
    sortOrder,
    {
      rows,
      range,
      show,
      limit: req.query.limit === undefined ? undefined : limit,
      thisMonth,
      reloadUrl: req.originalUrl,
      categories,
      scenarios,
      accounts,
      ruleCategories,
      uncategorizedCount: uncategorized,
      labelNames: allLabels.map((label) => label.name),
    },
  );

  res.send(html);
});

/** Create a single transaction via JSON */
router.post("/transactions", async (req: Request, res: Response) => {
  const { date, account, description, amount, category } = req.body;

  if (!date || !description || amount === undefined) {
    throw new ValidationError("date, description, and amount are required");
  }

  const numAmount = parseFloat(amount);
  if (isNaN(numAmount)) {
    throw new ValidationError("amount must be a valid number");
  }

  const db = databaseFor(req);
  // The repository links the row to its account by key, creating an account the name has not got yet (#1724).
  await servicesFor(req).get("transactionRepository").insertTransactions([
    {
      date,
      account: typeof account === "string" ? account : "",
      description,
      amount: numAmount,
      category: category || "Uncategorized",
      original_category: category || "Uncategorized",
      category_source: category ? "user" : "bank",
    },
  ]);

  // Retrieve the just-inserted transaction
  const rows = await db.allAsync<{ id: number }>(
    `SELECT id FROM transactions
     WHERE date = ? AND description = ? AND amount = ?
     ORDER BY id DESC LIMIT 1`,
    [date, description, numAmount],
  );

  const id = rows.length > 0 ? rows[0].id : null;
  success(
    res,
    {
      transaction: {
        id,
        date,
        account,
        description,
        amount: numAmount,
        category,
      },
    },
    201,
  );
});

/** Accounts (#2469): the answer card and the compact rows; ?show= and ?q= narrow the list */
router.get("/accounts", async (req: Request, res: Response) => {
  const services = servicesFor(req);
  const accountService = services.get("accountService");
  const show = isAccountShow(req.query.show) ? req.query.show : "all";
  const q = typeof req.query.q === "string" ? req.query.q : "";
  const [page, banks, unlinkedAccounts, simpleFinConnected, loanPaymentChoices, holdings, categories, ownedAssets] = await Promise.all([
    householdToday(req).then((today) => services.get("accountsPageService").build({ show, q, today })),
    services.get("bankService").getAllBanks(),
    accountService.getUnlinkedAccountNames(),
    // Only picks Add account's SimpleFIN link, so a failure falls back to the connect flow.
    services
      .get("simpleFinSyncService")
      .isConnected()
      .catch((err) => {
        console.error("SimpleFIN connection check error:", err instanceof Error ? err.name : typeof err);
        return false;
      }),
    services.get("loanService").getPaymentChoices(),
    services.get("investmentHoldingRepository").listHeld(),
    services.get("categoryService").getCategoryTree(),
    services.get("ownedAssetService").list(),
  ]);

  const html = generateAccountsView({
    page,
    holdings,
    loanPaymentChoices,
    categories,
    simpleFinConnected,
    openCreate: req.query.add === "manual",
    banks,
    unlinkedAccounts,
    fromImport: req.query.from === "import",
    ownedAssetChoices: ownedAssets.map((a) => ({ id: a.id, name: a.name, kind: a.kind })),
  });
  res.setHeader("Content-Type", "text/html");
  res.send(html);
});

/** Set a transaction's category; original_category is kept */
router.patch(
  "/transactions/:id/category",
  async (req: Request, res: Response) => {
    const service = servicesFor(req).get("transactionService");
    const id = Number.parseInt(paramString(req.params.id));
    const { category } = req.body;

    if (Number.isNaN(id)) {
      throw new ValidationError("Invalid transaction ID");
    }

    if (!category || typeof category !== "string" || category.trim() === "") {
      throw new ValidationError("Category is required");
    }

    await service.updateTransactionCategory(id, category.trim());

    console.log(`Updated transaction ${id} category to: ${category.trim()}`);

    success(res, {
      message: "Transaction category updated successfully",
    });
  },
);

/** Update transaction budget category override - handles PATCH requests to update a transaction's budget category override */
router.patch(
  "/transactions/:id/budget-category",
  async (req: Request, res: Response) => {
    const budgetRuleService =
      servicesFor(req).get("budgetRuleService");
    const id = Number.parseInt(paramString(req.params.id));
    const { ruleCategoryId } = req.body;

    if (Number.isNaN(id)) {
      throw new ValidationError("Invalid transaction ID");
    }

    // Allow null to clear the override
    const ruleCatId =
      ruleCategoryId === null || ruleCategoryId === undefined
        ? null
        : Number.parseInt(ruleCategoryId);

    if (ruleCatId !== null && Number.isNaN(ruleCatId)) {
      throw new ValidationError("Invalid rule category ID");
    }

    await budgetRuleService.setTransactionRuleCategoryOverride(id, ruleCatId);

    console.log(
      `Updated transaction ${id} budget category override to: ${ruleCatId}`,
    );

    success(res, {
      message: "Transaction budget category updated successfully",
    });
  },
);

router.post("/transactions/bulk/category", async (req: Request, res: Response) => {
  const { ids, category } = req.body ?? {};
  const service = servicesFor(req).get("transactionService");
  success(res, await service.bulkSetCategory(ids, category));
});

router.post("/transactions/bulk/category/restore", async (req: Request, res: Response) => {
  await servicesFor(req).get("transactionService").bulkRestoreCategories(req.body?.previous ?? []);
  success(res, { message: "Categories restored" });
});

router.post("/transactions/bulk/bucket", async (req: Request, res: Response) => {
  const { ids, ruleCategoryId } = req.body ?? {};
  const service = servicesFor(req).get("transactionService");
  const parsed = ruleCategoryId === null || ruleCategoryId === undefined ? null : Number(ruleCategoryId);
  success(res, await service.bulkSetBucket(ids, parsed));
});

router.post("/transactions/bulk/bucket/restore", async (req: Request, res: Response) => {
  await servicesFor(req).get("transactionService").bulkRestoreBuckets(req.body?.previous ?? []);
  success(res, { message: "Bucket overrides restored" });
});

/** Delete transaction route - handles DELETE requests to remove transactions */
router.delete("/transactions/:id", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("transactionService");
  const id = Number.parseInt(paramString(req.params.id));

  if (Number.isNaN(id)) {
    throw new ValidationError("Invalid transaction ID");
  }

  await service.deleteTransaction(id);

  success(res, {
    message: "Transaction deleted successfully",
  });
});

export default router;
