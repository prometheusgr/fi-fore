import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { householdMonth } from "../core/householdToday";
import { ValidationError } from "../errors/AppError";
import type { SavingsGoalInput } from "../models/SavingsGoal";
import { isValidMonth, parseIdParam, parseOptionalPositiveInt } from "../utils/validation";
import {
  renderGoalPreview,
  renderGoalRestatement,
  renderSavingsGoals,
  renderSavingsGoalsPage,
  type SavingsGoalsData,
} from "../views/SavingsGoalsView";

const router = Router();

const serviceFor = (req: Request) => servicesFor(req).get("savingsGoalService");

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function inputFrom(body: Record<string, unknown>): SavingsGoalInput {
  const accountId = text(body.account_id) ? parseOptionalPositiveInt(body.account_id) : null;
  if (accountId !== null && isNaN(accountId)) throw new ValidationError("Pick one of your accounts, or none");
  return {
    name: text(body.name),
    amount: Number(text(body.amount)),
    target_month: text(body.target_month),
    category: text(body.category),
    account_id: accountId,
  };
}

async function pageData(req: Request): Promise<SavingsGoalsData> {
  const service = serviceFor(req);
  const currentMonth = await householdMonth(req);
  const [goals, categories, accounts] = await Promise.all([service.list(currentMonth), service.savingsCategories(), service.openAccounts()]);
  return { goals, categories, accounts, currentMonth };
}

/** Savings goals under Plan items (#2301) */
router.get("/forecasts/goals", async (req: Request, res: Response) => {
  res.send(renderSavingsGoalsPage(await pageData(req)));
});

/** The monthly amount the form comes to; empty until the amount and month are there */
router.get("/forecasts/goals/preview", async (req: Request, res: Response) => {
  const amount = Number(text(req.query.amount));
  const month = req.query.target_month;
  if (!(Number.isFinite(amount) && amount > 0 && isValidMonth(month))) return void res.send("");
  const goalId = parseOptionalPositiveInt(req.query.goal_id);
  const preview = await serviceFor(req).preview({ amount, target_month: month }, await householdMonth(req), goalId && !isNaN(goalId) ? goalId : undefined);
  res.send(renderGoalPreview(preview));
});

/** Adds the goal and its Savings plan item */
router.post("/forecasts/goals", async (req: Request, res: Response) => {
  await serviceFor(req).create(inputFrom(req.body), await householdMonth(req));
  res.send(renderSavingsGoals(await pageData(req)));
});

/** Saves a goal; a new amount or month first shows what it does to the plan item, saved once confirmed */
router.post("/forecasts/goals/:id", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const input = inputFrom(req.body);
  const month = await householdMonth(req);
  const service = serviceFor(req);
  if (req.body.confirmed !== "1") {
    const restatement = await service.restatement(id, input, month);
    if (restatement.changes) {
      res.set({ "HX-Retarget": `#goal-confirm-${id}`, "HX-Reswap": "innerHTML" });
      return void res.send(renderGoalRestatement(restatement, id));
    }
  }
  await service.update(id, input, month);
  res.send(renderSavingsGoals(await pageData(req)));
});

/** Deletes a goal, keeping or removing its plan item as the household chose */
router.post("/forecasts/goals/:id/delete", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const choice = req.body?.plan_item;
  if (choice !== "keep" && choice !== "remove") throw new ValidationError("Say whether the plan item stays or goes");
  await serviceFor(req).delete(id, { keepPlanItem: choice === "keep" });
  res.send(renderSavingsGoals(await pageData(req)));
});

export default router;
