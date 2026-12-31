import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { RuleUndoSnapshot } from "../models/CategoryRule";
import { getCurrentMonth } from "../utils/dateUtils";
import { ValidationError } from "../errors/AppError";
import { categoriesPageUrl } from "../models/CategoriesPage";
import { renderRuleEvidence } from "../views/components/RuleEvidence";
import {
  renderRuleOfferBar,
  renderRuleOfferPreview,
  ruleOfferHeading,
  renderRuleSavedNotice,
  ruleBudgetWords,
  RuleBudgetLine,
  renderRuleUndoneNotice,
  renderRuleUpdatedNotice,
} from "../views/components/RuleOffer";
import { success } from "../utils/apiResponse";
import { parseIdParam } from "../utils/validation";

const router = Router();

const rulesFor = (req: Request) =>
  servicesFor(req).get("categoryRuleService");

// Rules live on the category they file into (#2479): the old page is Categories' With rules chip.
router.get("/category-rules", async (req: Request, res: Response) => {
  const rawCategoryId = req.query.categoryId;
  if (rawCategoryId === undefined) {
    res.redirect(categoriesPageUrl({ show: "with-rules" }));
    return;
  }
  const categoryId = parseIdParam(String(rawCategoryId), "categoryId");
  const category = await servicesFor(req).get("categoryService").getCategoryById(categoryId);
  res.redirect(categoriesPageUrl({ show: "with-rules", q: category?.name }));
});

// What the rule in a category's rule field matches now and what Save moves (#2479); ruleId when editing.
router.get("/category-rules/evidence", async (req: Request, res: Response) => {
  const categoryId = parseIdParam(String(req.query.categoryId ?? ""), "categoryId");
  const ruleId = req.query.ruleId === undefined ? undefined : parseIdParam(String(req.query.ruleId), "ruleId");
  const preview = await rulesFor(req).previewRule(String(req.query.pattern ?? ""), categoryId, ruleId);
  success(res, { ...preview, html: renderRuleEvidence(preview) });
});

// Empty body when there is nothing to offer, so the slot simply clears.
router.get("/category-rules/offer", async (req: Request, res: Response) => {
  const transactionId = parseIdParam(String(req.query.transactionId ?? ""), "transactionId");
  const offer = await rulesFor(req).getOffer(transactionId);
  res.type("html").send(offer ? renderRuleOfferBar(offer) : "");
});

// The offer as the field's current text would make it: the heading and lines under the field.
router.get("/category-rules/preview", async (req: Request, res: Response) => {
  const transactionId = parseIdParam(String(req.query.transactionId ?? ""), "transactionId");
  const offer = await rulesFor(req).previewOffer(transactionId, String(req.query.pattern ?? ""));
  success(res, {
    heading: ruleOfferHeading(offer),
    html: renderRuleOfferPreview(offer),
    coversEdited: offer.coversEdited,
  });
});

// A failed lookup drops the line, not the notice: the rule is already saved.
async function budgetLineFor(
  req: Request,
  categoryName: string,
  changed: number,
): Promise<RuleBudgetLine | undefined> {
  if (changed === 0) return undefined;
  try {
    const month = getCurrentMonth();
    const coverage = await servicesFor(req)
      .get("categoryBudgetService")
      .getCoverage(categoryName, month);
    return { coverage, category: categoryName, month, changed };
  } catch (err) {
    console.error("Looking up the rule category's budget failed:", err);
    return undefined;
  }
}

router.post("/category-rules", async (req: Request, res: Response) => {
  const categoryId = parseIdParam(String(req.body?.categoryId ?? ""), "categoryId");
  const { rule, changed } = await rulesFor(req).saveAndApply(
    String(req.body?.pattern ?? ""),
    categoryId,
  );
  const budget = await budgetLineFor(req, rule.category_name, changed.length);
  success(
    res,
    {
      ruleId: rule.id,
      changed: changed.length,
      noticeHtml: renderRuleSavedNotice(rule.id, changed.length, budget),
      budget: ruleBudgetWords(budget),
    },
    201,
  );
});

// Undo of a removal: the rows kept their category, so the rule comes back without applying.
router.post("/category-rules/restore", async (req: Request, res: Response) => {
  const categoryId = parseIdParam(String(req.body?.categoryId ?? ""), "categoryId");
  const rule = await rulesFor(req).addRule(String(req.body?.pattern ?? ""), categoryId);
  success(res, { ruleId: rule.id }, 201);
});

router.delete("/category-rules/:id", async (req: Request, res: Response) => {
  const { kept } = await rulesFor(req).removeRule(parseIdParam(req.params.id));
  success(res, { kept });
});

// Rows a category change would move; 0 when the edit's pattern changes the match.
router.get("/category-rules/:id/move-count", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const categoryId = parseIdParam(String(req.query.categoryId ?? ""), "categoryId");
  const count = await rulesFor(req).countRowsToMoveOnEdit(
    id,
    String(req.query.pattern ?? ""),
    categoryId,
  );
  success(res, { count });
});

// Edit (#770): "move" (default) recategorizes the rule's rows, "keep" leaves them.
router.patch("/category-rules/:id", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const categoryId = parseIdParam(String(req.body?.categoryId ?? ""), "categoryId");
  const rows = req.body?.rows === undefined ? "move" : String(req.body.rows);
  const result = await rulesFor(req).editRule(
    id,
    String(req.body?.pattern ?? ""),
    categoryId,
    rows as "move" | "keep",
  );
  success(res, {
    ruleId: result.rule.id,
    moved: result.moved,
    // What the edit notice's Undo posts back to /:id/undo, like the removed notice's fields.
    previous: {
      pattern: result.previous.pattern,
      categoryId: result.previous.category_id,
    },
    noticeHtml: renderRuleUpdatedNotice(result.rule.id, result.moved, {
      pattern: result.previous.pattern,
      categoryId: result.previous.category_id,
    }),
  });
});

// Undo: no body deletes a new rule; a previous definition restores an edited one (#770).
router.post("/category-rules/:id/undo", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const { restored } = await rulesFor(req).undoRule(id, undoSnapshotFromBody(req.body));
  success(res, {
    restored: restored.length,
    noticeHtml: renderRuleUndoneNotice(restored),
  });
});

function undoSnapshotFromBody(body: unknown): RuleUndoSnapshot | undefined {
  const hasPattern = (body as Record<string, unknown>)?.pattern !== undefined;
  const hasCategoryId = (body as Record<string, unknown>)?.categoryId !== undefined;
  if (!hasPattern && !hasCategoryId) return undefined;
  if (!hasPattern || !hasCategoryId) {
    throw new ValidationError("Undo needs both pattern and categoryId");
  }
  const record = body as Record<string, unknown>;
  return {
    pattern: String(record.pattern),
    categoryId: parseIdParam(String(record.categoryId), "categoryId"),
  };
}

export default router;
