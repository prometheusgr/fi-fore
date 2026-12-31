import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { StarterOffer } from "../models/StarterOffer";
import { CategoryWithPath, withoutSubtree } from "../models/Category";
import {
  CATEGORY_SHOWS,
  CategoryMergeUndo,
  CategoryRulePickerData,
  DEFAULT_CATEGORY_SHOW,
  DeletedCategory,
  FoldedNote,
  MERGE_CHILDREN,
  MergeChildren,
} from "../models/CategoriesPage";
import type { CategorySource, MerchantSortUndo, SortedCharge } from "../models/CategoryRule";
import { generateCategoryEditView } from "../views/CategoryEditView";
import { withoutUncategorized } from "../services/CategoriesPageService";
import { renderCategoryPicker } from "../views/components/CategoryRow";
import { success } from "../utils/apiResponse";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";
import { parseIdParam, parseOptionalPositiveInt, queryEnum, queryString } from "../utils/validation";

const router = Router();

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isoDate(value: unknown): string | undefined {
  const text = queryString(value);
  if (!text || !ISO_DATE.test(text)) return undefined;
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? text : undefined;
}

const PICKER_FIELDS = ["bucket", "move", "rename", "merge", "rule"] as const;

// The offer is optional chrome: a failed plan must not take the category list down with it.
async function planStarterOffer(req: Request): Promise<StarterOffer | undefined> {
  try {
    return await servicesFor(req).get("starterOfferService").plan();
  } catch (err) {
    console.error("Error planning the starter offer:", err);
    return undefined;
  }
}

/** Categories (#2477): Show chips and search come in the query; bucketFor opens a category's bucket picker (#1308) */
router.get("/categories", async (req: Request, res: Response) => {
  const data = await servicesFor(req).get("categoriesPageService").build({
    show: queryEnum(req.query.show, CATEGORY_SHOWS, DEFAULT_CATEGORY_SHOW),
    q: queryString(req.query.q),
    bucketFor: queryString(req.query.bucketFor),
    from: isoDate(req.query.dateFrom),
    to: isoDate(req.query.dateTo),
  });
  res.setHeader("Content-Type", "text/html");
  res.send(generateCategoryEditView({ ...data, starterOffer: await planStarterOffer(req) }));
});

/** Every category as JSON, for pickers that rebuild their options */
router.get("/categories/list", async (req: Request, res: Response) => {
  success(res, await servicesFor(req).get("categoryService").getAllCategories({ usage: true }));
});

/** The starter category changes this household can be offered (#933); read-only */
router.get("/categories/starter-offer", async (req: Request, res: Response) => {
  success(res, await servicesFor(req).get("starterOfferService").plan());
});

/** Applies the checked starter lines in one transaction (#934) */
router.post("/categories/starter-offer/apply", async (req: Request, res: Response) => {
  const keys: unknown = req.body?.keys;
  if (!Array.isArray(keys) || !keys.every((key) => typeof key === "string")) {
    throw new ValidationError("keys must be an array of line keys");
  }
  success(res, await servicesFor(req).get("starterOfferService").apply(keys));
});

/** Records the current starter version and stops the offer (#934) */
router.post("/categories/starter-offer/keep", async (req: Request, res: Response) => {
  await servicesFor(req).get("starterOfferService").keep();
  success(res, { kept: true });
});

function parseParentId(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = parseOptionalPositiveInt(value);
  if (parsed === null || Number.isNaN(parsed)) throw new ValidationError("parentId must be a positive integer");
  return parsed;
}

/** Creates a category, JSON: Categories' + New category and every row's picker; bucket "default" lets fi-fore pick (#2424) */
router.post("/categories/quick", async (req: Request, res: Response) => {
  const categoryService = servicesFor(req).get("categoryService");
  const { name, bucket } = req.body;
  if (typeof name !== "string" || name.trim().length === 0) {
    res.status(400).json({ success: false, message: "Category name must be a non-empty string" });
    return;
  }
  let parentId: number | null;
  try {
    parentId = parseParentId(req.body.parentId);
  } catch (err) {
    res.status(400).json({ success: false, message: (err as Error).message });
    return;
  }
  if (bucket !== undefined && bucket !== "default" && !(Number.isInteger(bucket) && bucket > 0)) {
    res.status(400).json({ success: false, message: 'bucket must be "default" or a bucket id' });
    return;
  }
  // Its pickers read `message`; a 500 keeps fixed copy so internals stay out of it.
  try {
    const result =
      bucket === undefined
        ? await categoryService.createCategory(name.trim(), parentId)
        : await categoryService.createCategoryFromRow(name.trim(), parentId, bucket === "default" ? null : bucket);
    if (!result.success) {
      res.status(400).json(result);
      return;
    }
    res.json({
      success: true,
      message: result.message,
      categoryId: result.categoryId,
      categoryName: name.trim(),
      categories: await categoryService.getCategoryTree({ usage: true }),
    });
  } catch (error) {
    console.error("Error creating category:", error);
    res.status(500).json({ success: false, message: "Error creating category" });
  }
});

/** Adds every category the transactions name that the list lacks */
router.post("/categories/sync", async (req: Request, res: Response) => {
  const result = await servicesFor(req).get("categoryService").syncCategoriesFromTransactions();
  if (!result.success) throw new ValidationError(result.message);
  success(res, result);
});

async function categoryWithBuckets(req: Request, id: number): Promise<CategoryWithPath> {
  const categories = await servicesFor(req).get("categoryService").getAllCategoriesWithBuckets({ usage: true });
  const category = categories.find((c) => c.id === id);
  if (!category) throw new NotFoundError("Category", id);
  return category;
}

/** A row's inline picker: its bucket, where it sits, its name, or what it merges into */
router.get("/categories/:id/picker", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const field = req.query.field;
  if (typeof field !== "string" || !(PICKER_FIELDS as readonly string[]).includes(field)) {
    throw new ValidationError(`field must be one of ${PICKER_FIELDS.join(", ")}`);
  }
  const category = await categoryWithBuckets(req, id);
  const services = servicesFor(req);
  let html: string;
  if (field === "bucket") {
    html = renderCategoryPicker({ field, category, buckets: await services.get("budgetRuleService").getBucketOptions() });
  } else if (field === "move") {
    const tree = withoutSubtree(await services.get("categoryService").getCategoryTree({ usage: true }), id);
    html = renderCategoryPicker({ field, category, categories: tree });
  } else if (field === "rule") {
    html = renderCategoryPicker(await rulePickerData(req, category));
  } else if (field === "merge") {
    html = renderCategoryPicker({ field, category, ...(await services.get("categoryService").mergePreview(id)) });
  } else {
    html = renderCategoryPicker({ field: "rename", category });
  }
  res.setHeader("Content-Type", "text/html");
  res.send(html);
});

// Add a rule opens empty; a rule's pencil opens that rule, which must file into this category.
async function rulePickerData(req: Request, category: CategoryWithPath): Promise<CategoryRulePickerData> {
  const services = servicesFor(req);
  if (req.query.ruleId === undefined) return { field: "rule", category, rule: null, categories: [], evidence: null };
  const ruleId = parseIdParam(String(req.query.ruleId), "ruleId");
  const rules = services.get("categoryRuleService");
  const rule = await rules.getById(ruleId);
  if (!rule || rule.category_id !== category.id) throw new NotFoundError("Category rule", ruleId);
  const [categories, evidence] = await Promise.all([
    services.get("categoryService").getCategoryTree({ usage: true }),
    rules.previewRule(rule.pattern, rule.category_id, rule.id),
  ]);
  return { field: "rule", category, rule, categories: withoutUncategorized(categories), evidence };
}

function parseBucketId(value: unknown): number | null {
  if (value === null) return null;
  if (Number.isInteger(value) && (value as number) > 0) return value as number;
  throw new ValidationError("ruleCategoryId must be a bucket id or null");
}

/** The one endpoint that sets a category's bucket (#340); `previous` in the answer is what its Undo sends back */
router.put("/categories/:id/bucket", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const assumed = req.body?.assumed === true;
  const change = await servicesFor(req).get("budgetRuleService").setCategoryBucket(id, parseBucketId(req.body?.ruleCategoryId), assumed);
  success(res, change);
});

// "Already exists" is a clash with another category; anything else is the request's own fault.
function refusal(message: string, id: number): Error {
  if (message === "Category not found") return new NotFoundError("Category", id);
  return /already exists/i.test(message) ? new ConflictError(message) : new ValidationError(message);
}

router.post("/categories/:id/rename", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const name = req.body?.name;
  if (typeof name !== "string") throw new ValidationError("name must be a string");
  const result = await servicesFor(req).get("categoryService").renameCategory(id, name);
  if (!result.success) throw refusal(result.message, id);
  success(res, { id, name: name.trim() });
});

router.post("/categories/:id/move", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const parentId = parseParentId(req.body?.parentId);
  const result = await servicesFor(req).get("categoryService").updateCategoryParent(id, parentId);
  if (!result.success) throw refusal(result.message, id);
  success(res, { id, parentId });
});

/** Deletes an unused category; the answer carries what Undo restores */
router.delete("/categories/:id", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const result = await servicesFor(req).get("categoryService").deleteCategory(id);
  if (!result.success) {
    if (result.message === "Category not found") throw new NotFoundError("Category", id);
    throw new ConflictError(result.message);
  }
  success(res, { deleted: result.deleted });
});

function parseDeleted(body: unknown): DeletedCategory {
  const value = (body ?? {}) as Record<string, unknown>;
  if (typeof value.name !== "string" || value.name.trim() === "") throw new ValidationError("name is required");
  const sortOrder = Number.isInteger(value.sortOrder) ? (value.sortOrder as number) : 0;
  const mapping = value.mapping as { ruleCategoryId?: unknown; assumed?: unknown } | null | undefined;
  if (mapping != null && !Number.isInteger(mapping.ruleCategoryId)) throw new ValidationError("mapping.ruleCategoryId must be a bucket id");
  return {
    name: value.name,
    parentId: parseParentId(value.parentId),
    sortOrder,
    mapping: mapping == null ? null : { ruleCategoryId: mapping.ruleCategoryId as number, assumed: mapping.assumed === true },
  };
}

/** Delete's Undo */
router.post("/categories/restore", async (req: Request, res: Response) => {
  success(res, await servicesFor(req).get("categoryService").restoreCategory(parseDeleted(req.body)));
});

function parseChildren(value: unknown): MergeChildren {
  if (value === undefined) return "target";
  if (typeof value === "string" && (MERGE_CHILDREN as readonly string[]).includes(value)) return value as MergeChildren;
  throw new ValidationError(`children must be one of ${MERGE_CHILDREN.join(", ")}`);
}

/** Merge into… (#2478): the answer counts what moved and carries what its Undo moves back */
router.post("/categories/:id/merge", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  const targetId = req.body?.targetId;
  if (!Number.isInteger(targetId) || targetId <= 0) throw new ValidationError("targetId must be a category id");
  success(res, await servicesFor(req).get("categoryService").mergeCategory(id, targetId, parseChildren(req.body?.children)));
});

function idList(value: unknown, field: string): number[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((id) => Number.isInteger(id) && id > 0)) throw new ValidationError(`${field} must be a list of ids`);
  return value as number[];
}

const MONTH = /^\d{4}-\d{2}$/;

function parseFoldedNotes(value: unknown): FoldedNote[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ValidationError("foldedNotes must be a list");
  return value.map((note: Record<string, unknown>) => {
    const texts = [note?.keptNotes, note?.sourceNotes];
    const targetNotes = note?.targetNotes ?? null;
    if (!Number.isInteger(note?.keptId) || typeof note.month !== "string" || !MONTH.test(note.month)) {
      throw new ValidationError("foldedNotes entries need keptId and a YYYY-MM month");
    }
    if (!texts.every((text) => typeof text === "string") || (targetNotes !== null && typeof targetNotes !== "string")) {
      throw new ValidationError("foldedNotes texts must be strings");
    }
    return {
      month: note.month,
      keptId: note.keptId as number,
      keptNotes: note.keptNotes as string,
      targetNotes: targetNotes as string | null,
      sourceNotes: note.sourceNotes as string,
    };
  });
}

function parseMergeUndo(body: unknown): CategoryMergeUndo {
  const value = (body ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(value.targetId)) throw new ValidationError("targetId must be a category id");
  return {
    category: parseDeleted(value.category),
    targetId: value.targetId as number,
    transactionIds: idList(value.transactionIds, "transactionIds"),
    preRuleIds: idList(value.preRuleIds, "preRuleIds"),
    forecastIds: idList(value.forecastIds, "forecastIds"),
    ruleIds: idList(value.ruleIds, "ruleIds"),
    accountIds: idList(value.accountIds, "accountIds"),
    childIds: idList(value.childIds, "childIds"),
    childParentId: parseParentId(value.childParentId),
    noteIds: idList(value.noteIds, "noteIds"),
    foldedNotes: parseFoldedNotes(value.foldedNotes),
  };
}

/** Merge's Undo */
router.post("/categories/merge/undo", async (req: Request, res: Response) => {
  success(res, await servicesFor(req).get("categoryService").undoMerge(parseMergeUndo(req.body)));
});

function categoryIdOf(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) <= 0) throw new ValidationError("categoryId must be a category id");
  return value as number;
}

function requireIds(value: unknown): number[] {
  const ids = idList(value, "ids");
  if (ids.length === 0) throw new ValidationError("ids must be a list of ids");
  return ids;
}

function parsePattern(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ValidationError("pattern must be a string or null");
  return value;
}

const SOURCES: readonly CategorySource[] = ["bank", "rule", "user"];

function parseSortedCharge(value: Record<string, unknown>): SortedCharge {
  const category = value?.category ?? null;
  if (!Number.isInteger(value?.id) || (category !== null && typeof category !== "string") || !SOURCES.includes(value.source as CategorySource)) {
    throw new ValidationError("charges entries need an id, a category and a source");
  }
  return { id: value.id as number, category: category as string | null, source: value.source as CategorySource };
}

function parseSortUndo(value: unknown): MerchantSortUndo {
  const undo = (value ?? {}) as Record<string, unknown>;
  const ruleId = undo.ruleId ?? null;
  if (ruleId !== null && !Number.isInteger(ruleId)) throw new ValidationError("undo.ruleId must be a rule id or null");
  if (!Array.isArray(undo.charges)) throw new ValidationError("undo.charges must be a list");
  return { ruleId: ruleId as number | null, charges: undo.charges.map(parseSortedCharge) };
}

/** To sort's Choose category (#2480): files a merchant's charges, and with Always makes its rule */
router.post("/categories/to-sort", async (req: Request, res: Response) => {
  const request = { categoryId: categoryIdOf(req.body?.categoryId), ids: requireIds(req.body?.ids), pattern: parsePattern(req.body?.pattern) };
  success(res, await servicesFor(req).get("categoryRuleService").sortMerchant(request));
});

/** To sort's Undo */
router.post("/categories/to-sort/undo", async (req: Request, res: Response) => {
  const undo = parseSortUndo(req.body?.undo);
  success(res, await servicesFor(req).get("categoryRuleService").undoSort(categoryIdOf(req.body?.categoryId), undo));
});

export default router;
