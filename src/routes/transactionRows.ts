import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { NotFoundError, ValidationError } from "../errors/AppError";
import { isValidMonth, paramString } from "../utils/validation";
import { AccountType } from "../models/Account";
import type { MonthlyReconciliation, TransactionWithMatch } from "../models/Reconciliation";
import type { CategoryBucketWrite } from "../models/BudgetRule";
import { renderBankRow, renderRowPicker, type TransactionRowSurface } from "../views/components/TransactionRow";
import { success } from "../utils/apiResponse";
import { renderTransactionsPageRow } from "../views/components/TransactionsPageRow";
import { transactionsPageRows } from "./transactionsPageRows";
import { renderAskAboutForm } from "../views/reconciliation/shared/AskAboutForm";

const router = Router();

// Each list's rows, as the month's reconciliation holds them.
const SURFACE_ROWS: Record<Exclude<TransactionRowSurface, "transactions">, (r: MonthlyReconciliation) => TransactionWithMatch[]> = {
  reviewed: (r) => r.reviewed_transactions,
  "needs-review": (r) => r.unmatched_transactions,
};
const FIELDS = new Set(["category", "bucket"]);

function transactionId(req: Request): number {
  const id = Number.parseInt(paramString(req.params.id), 10);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError("Invalid transaction ID");
  return id;
}

function positiveInt(value: unknown, what: string): number {
  if (!Number.isInteger(value) || (value as number) <= 0) throw new ValidationError(`Invalid ${what}`);
  return value as number;
}

function optionalId(value: unknown, what: string): number | null {
  return value === null ? null : positiveInt(value, what);
}

// Undo comes back from the browser, so every field is checked before it is written.
function undoWriteOf(req: Request, transactionId: number): CategoryBucketWrite {
  const undo = req.body?.undo;
  if (typeof undo !== "object" || undo === null) throw new ValidationError("Nothing to undo");
  if (undo.transactionId !== transactionId) throw new ValidationError("That undo is for another charge");
  const mapping = undo.mapping;
  if (mapping !== null && (typeof mapping !== "object" || typeof mapping.assumed !== "boolean")) {
    throw new ValidationError("Invalid previous bucket");
  }
  return {
    categoryId: positiveInt(undo.categoryId, "category"),
    mapping: mapping === null ? null : { ruleCategoryId: positiveInt(mapping.ruleCategoryId, "bucket"), assumed: mapping.assumed },
    transactionId,
    overrideId: optionalId(undo.overrideId, "override"),
  };
}

function surfaceOf(req: Request): TransactionRowSurface {
  const surface = String(req.query.surface ?? "");
  if (surface !== "transactions" && !Object.hasOwn(SURFACE_ROWS, surface)) throw new ValidationError("Unknown list");
  return surface as TransactionRowSurface;
}

// The Transactions page lists every row, whatever its month's lists say of it.
async function transactionsPageRow(req: Request, id: number): Promise<string> {
  const transaction = await servicesFor(req).get("transactionService").getTransactionById(id);
  if (!transaction) throw new NotFoundError("Transaction", id);
  const [row] = await transactionsPageRows(req, [transaction]);
  return renderTransactionsPageRow(row);
}

// One row's fresh HTML for the list it sits on, so an edit swaps it in place (TRANSACTION_ROW_SPEC.md › One edit pattern).
router.get("/transaction-rows/:id", async (req: Request, res: Response) => {
  const id = transactionId(req);
  const surface = surfaceOf(req);
  if (surface === "transactions") {
    res.send(await transactionsPageRow(req, id));
    return;
  }
  const month = String(req.query.month ?? "");
  if (!isValidMonth(month)) throw new ValidationError("Invalid month");

  // A row reads the same under any account filter, so look it up across every type.
  const reconciliation = await servicesFor(req)
    .get("reconciliationService")
    .getMonthlyReconciliation(month, Object.values(AccountType));
  const transaction = SURFACE_ROWS[surface](reconciliation).find((t) => t.transaction_id === id);
  if (!transaction) throw new NotFoundError("Row on that list", id);
  await servicesFor(req).get("budgetRuleService").labelBuckets([transaction]);
  res.send(renderBankRow(transaction, { surface, month }));
});

router.get("/transaction-rows/:id/picker", async (req: Request, res: Response) => {
  const id = transactionId(req);
  const field = String(req.query.field ?? "");
  if (!FIELDS.has(field)) throw new ValidationError("That field can't be changed here");

  const transaction = await servicesFor(req).get("transactionService").getTransactionById(id);
  if (!transaction) throw new NotFoundError("Transaction", id);
  if (field === "bucket") {
    const context = await servicesFor(req).get("budgetRuleService").bucketPickerContext(transaction);
    res.send(renderRowPicker({ field: "bucket", transactionId: id, ...context }));
    return;
  }
  const [categories, parentBuckets, buckets] = await Promise.all([
    servicesFor(req).get("categoryService").getCategoryTree({ usage: true }),
    servicesFor(req).get("budgetRuleService").bucketNamesByCategoryId(),
    servicesFor(req).get("budgetRuleService").getBucketOptions(),
  ]);
  res.send(renderRowPicker({ field: "category", transactionId: id, current: transaction.category, categories, buckets, parentBuckets }));
});

// The row's bucket edit at its default scope: every charge of the category takes the bucket (#2424).
router.patch("/transaction-rows/:id/category-bucket", async (req: Request, res: Response) => {
  const id = transactionId(req);
  const ruleCategoryId = positiveInt(req.body?.ruleCategoryId, "bucket");
  success(res, await servicesFor(req).get("budgetRuleService").setCategoryBucketFromCharge(id, ruleCategoryId));
});

router.post("/transaction-rows/:id/category-bucket/undo", async (req: Request, res: Response) => {
  const id = transactionId(req);
  await servicesFor(req).get("budgetRuleService").undoCategoryBucketChange(undoWriteOf(req, id));
  success(res, { undone: true });
});

// Ask about it (#2689): the inline form, then the mail draft's link once the charge is noted.
router.get("/transaction-rows/:id/ask", async (req: Request, res: Response) => {
  res.send(renderAskAboutForm(await servicesFor(req).get("askAboutService").draftFor(transactionId(req))));
});

router.post("/transaction-rows/:id/ask", async (req: Request, res: Response) => {
  success(res, await servicesFor(req).get("askAboutService").send(transactionId(req), req.body ?? {}));
});

export default router;
