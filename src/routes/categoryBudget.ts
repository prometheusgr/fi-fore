/** Days budget modal: set, edit and remove a category budget (docs/CATEGORY_FORECASTS_DAYS_SPEC.md) */

import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { CategoryBudgetService } from "../services/CategoryBudgetService";
import { generateCategoryBudgetModal } from "../views/reconciliation/components/CategoryBudgetModal";
import { DEFAULT_BUDGET_FREQUENCY } from "../utils/budgetSeed";
import { parseAccountTypes } from "../utils/queryUtils";
import { success } from "../utils/apiResponse";
import { isValidMonth, paramString, parseOptionalPositiveInt } from "../utils/validation";
import { AppError, ValidationError } from "../errors/AppError";

const router = Router();

function budgets(req: Request): CategoryBudgetService {
  return servicesFor(req).get("categoryBudgetService");
}

function monthOf(value: unknown): string {
  if (!isValidMonth(value)) throw new ValidationError("A month (YYYY-MM) is required");
  return value;
}

function budgetId(req: Request): number {
  const id = parseOptionalPositiveInt(paramString(req.params.id));
  if (id === null || isNaN(id)) throw new ValidationError("Invalid budget id");
  return id;
}

router.get("/category-budget/form", async (req: Request, res: Response) => {
  try {
    const month = monthOf(req.query.month);
    const accountTypes = parseAccountTypes(req.query.accountTypes);
    const forecastId = parseOptionalPositiveInt(req.query.forecast_id);
    if (forecastId !== null && !isNaN(forecastId)) {
      const item = await budgets(req).getBudget(forecastId);
      const { heldElsewhere, covers } = await budgets(req).getNesting(item.category, month, accountTypes);
      res.send(
        generateCategoryBudgetModal({
          month,
          category: item.category,
          forecastId: item.id,
          amount: 0 - item.amount,
          frequency: item.frequency,
          notes: item.notes,
          startMonth: item.target_month,
          nesting: { heldElsewhere, covers },
        }),
      );
      return;
    }
    const category = String(req.query.category || "");
    if (!category) throw new ValidationError("Category is required");
    const nesting = await budgets(req).getNesting(category, month, accountTypes);
    const seed = await budgets(req).getSeed(category, month, accountTypes, nesting.heldElsewhere);
    res.send(
      generateCategoryBudgetModal({
        month,
        category,
        amount: seed.amount,
        frequency: DEFAULT_BUDGET_FREQUENCY,
        seedSource: seed.source,
        nesting: { heldElsewhere: nesting.heldElsewhere, covers: nesting.covers },
        parent: nesting.parent,
      }),
    );
  } catch (err) {
    const status = err instanceof AppError ? err.statusCode : 500;
    if (status === 500) console.error("Error rendering the budget form:", err);
    res.status(status).send("Couldn't open the budget");
  }
});

router.post("/category-budget", async (req: Request, res: Response) => {
  const { category, amount, frequency, notes } = req.body;
  const item = await budgets(req).setBudget(
    monthOf(req.body.month),
    { category, amount: parseFloat(amount), frequency, notes, lowerParent: req.body.parent_budget === "lower" },
    parseAccountTypes(req.body.accountTypes),
  );
  success(res, { item }, 201);
});

router.put("/category-budget/:id", async (req: Request, res: Response) => {
  const { amount, frequency, notes } = req.body;
  const item = await budgets(req).updateBudget(budgetId(req), {
    amount: parseFloat(amount),
    frequency,
    notes,
  });
  success(res, { item });
});

router.delete("/category-budget/:id", async (req: Request, res: Response) => {
  const result = await budgets(req).removeBudget(
    budgetId(req),
    monthOf(req.query.month),
    parseAccountTypes(req.query.accountTypes),
  );
  success(res, result);
});

router.post("/category-budget/:id/restore", async (req: Request, res: Response) => {
  const result = await budgets(req).restoreBudget(budgetId(req), monthOf(req.body.month));
  success(res, result);
});

export default router;
