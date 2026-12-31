import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { generateBudgetRuleConfigView } from "../views/BudgetRuleConfigView";
import { success } from "../utils/apiResponse";
import { ValidationError } from "../errors/AppError";
import { paramString } from "../utils/validation";
import { yearPageUrl } from "../models/YearPage";

const router = Router();

// Budget History is parked; the split by year lives on Year (#2322, #2485).
router.get("/historical", (_req: Request, res: Response) => {
  res.redirect(302, yearPageUrl());
});

async function renderConfigPage(req: Request, extra: { offAmountPercent?: number | string; offAmountSaved?: boolean; offAmountError?: string } = {}): Promise<string> {
  const budgetRuleService = servicesFor(req).get('budgetRuleService');
  const accountService = servicesFor(req).get('accountService');

  // Ensure a default rule exists (creates 50/30/20 if none exists)
  await budgetRuleService.ensureDefaultRuleExists();

  const [budgetRules, accounts, offAmountPercent] = await Promise.all([
    budgetRuleService.getAllBudgetRules(),
    accountService.getAllAccountsWithStats(),
    servicesFor(req).get("surpriseService").getOffAmountPercent(),
  ]);

  return generateBudgetRuleConfigView({
    budgetRules,
    activeRule: budgetRules.find((r) => r.is_active) || null,
    accounts,
    ...extra,
    offAmountPercent: extra.offAmountPercent ?? offAmountPercent,
  });
}

/** Configuration page - budget rules, surprises and account defaults; buckets are set on Categories (#2477) */
router.get("/config", async (req: Request, res: Response) => {
  try {
    res.send(await renderConfigPage(req));
  } catch (error) {
    console.error("Error rendering budget rule config page:", error);
    res.status(500).send("Error loading configuration page");
  }
});

router.post("/off-amount", async (req: Request, res: Response) => {
  const raw = String(req.body?.off_amount_percent ?? "").trim();
  try {
    await servicesFor(req).get("surpriseService").setOffAmountPercent(raw === "" ? Number.NaN : Number(raw));
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    // 200, not 400: htmx drops 4xx bodies, and the form must show why it didn't save.
    res.send(await renderConfigPage(req, { offAmountPercent: raw, offAmountError: err.message }));
    return;
  }
  res.send(await renderConfigPage(req, { offAmountSaved: true }));
});

/** Create new budget rule */
router.post("/", async (req: Request, res: Response) => {
  const budgetRuleService = servicesFor(req).get('budgetRuleService');
  const { name, description, categories } = req.body;

  if (!name || !categories || !Array.isArray(categories)) {
    throw new ValidationError(
      "Missing required fields: name and categories array"
    );
  }

  const ruleId = await budgetRuleService.createBudgetRule(
    name,
    description || "",
    categories
  );

  success(res, { id: ruleId });
});

/** Update budget rule */
router.put("/:id", async (req: Request, res: Response) => {
  const budgetRuleService = servicesFor(req).get('budgetRuleService');
  const id = Number.parseInt(paramString(req.params.id), 10);
  const { name, description } = req.body;

  if (!name) {
    throw new ValidationError("Missing required field: name");
  }

  await budgetRuleService.updateBudgetRule(id, name, description || "");

  success(res, {});
});

/** Delete budget rule */
router.delete("/:id", async (req: Request, res: Response) => {
  const budgetRuleService = servicesFor(req).get('budgetRuleService');
  const id = Number.parseInt(paramString(req.params.id), 10);

  await budgetRuleService.deleteBudgetRule(id);

  success(res, {});
});

/** Activate budget rule */
router.post("/:id/activate", async (req: Request, res: Response) => {
  const budgetRuleService = servicesFor(req).get('budgetRuleService');
  const id = Number.parseInt(paramString(req.params.id), 10);

  await budgetRuleService.setActiveBudgetRule(id);

  success(res, {});
});

/** Set account default rule category */
router.post(
  "/accounts/:id/default-rule-category",
  async (req: Request, res: Response) => {
    const budgetRuleService = servicesFor(req).get('budgetRuleService');
    const accountId = Number.parseInt(paramString(req.params.id), 10);
    const { ruleCategoryId } = req.body;

    await budgetRuleService.setAccountDefaultRuleCategory(
      accountId,
      ruleCategoryId ? Number.parseInt(ruleCategoryId, 10) : null
    );

    success(res, {});
  }
);

export default router;
