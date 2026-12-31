import {
  BucketMove,
  CategoryRule,
  CategoryRuleWithCount,
  OfferBucket,
  RuleChangedRow,
  RuleEditResult,
  RuleMove,
  RulePreview,
  RuleEditRowsChoice,
  RuleOffer,
  RuleSuggestion,
  RuleUndoSnapshot,
  MerchantSort,
  MerchantSortUndo,
} from "../models/CategoryRule";
import {
  BucketOutflowRow,
  CategoryRuleRepository,
  RuleMatchGroup,
} from "../repositories/CategoryRuleRepository";
import { FALLBACK_BUCKET } from "./defaultCategoryBuckets";
import { resolveEffectiveBucket } from "./effectiveBucket";
import { roundMoney } from "../utils/moneyUtils";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import { TransactionRepository } from "../repositories/TransactionRepository";
import { CategoryService } from "./CategoryService";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../errors/AppError";
import { sqliteErrorCode } from "../utils/sqliteErrors";
import {
  MerchantGroup,
  RULE_EXAMPLES_SHOWN,
  addMerchantBreadth,
  groupByMerchant,
  groupMerchantCharges,
  suggestRulePattern,
} from "../utils/rulePattern";

export type CategoryRuleMatcher = (
  description: string | null | undefined,
) => CategoryRule | undefined;

// Mirrors SQLite's LOWER(TRIM(x)) so the matcher agrees with the unique index and the SQL applies.
function matchKey(text: string): string {
  return text.replace(/^ +| +$/g, "").replace(/[A-Z]/g, (c) => c.toLowerCase());
}

interface KeyedRule {
  rule: CategoryRule;
  key: string;
  length: number;
}

function keyed(rule: CategoryRule): KeyedRule {
  const key = matchKey(rule.pattern);
  return { rule, key, length: [...key].length };
}

function matchesKey(rule: CategoryRule, pattern: string, description: string): boolean {
  return rule.match_type === "exact"
    ? description === pattern
    : description.includes(pattern);
}

// Longest pattern wins; on a tie exact beats contains, then the lower id. Mirrors RULE_GOVERNS in the repository.
function beats(a: KeyedRule, b: KeyedRule): boolean {
  if (a.length !== b.length) return a.length > b.length;
  if (a.rule.match_type !== b.rule.match_type) return a.rule.match_type === "exact";
  return a.rule.id < b.rule.id;
}

const sameBucket = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

// The spending that changes bucket. The sum is known only when every moving row has a bucket to
// leave: its category's (own or inherited), else the Wants fallback the ratio applies, and no
// override or account default sends it elsewhere. Otherwise null, and the phrase is dropped.
function summarizeBucketMove(
  groups: BucketOutflowRow[],
  target: OfferBucket | null,
): BucketMove | null {
  if (target?.kind !== "bucket") return null;
  const leaving = new Map<string, number>();
  for (const group of groups) {
    const from = group.bucket ?? (Number(group.income) ? null : FALLBACK_BUCKET);
    if (from === null || Number(group.rerouted) > 0) return null;
    if (sameBucket(from, target.name)) continue;
    leaving.set(from, (leaving.get(from) ?? 0) + Number(group.outflow));
  }
  const amount = roundMoney([...leaving.values()].reduce((sum, part) => sum + part, 0));
  if (amount <= 0) return null;
  return { amount, from: leaving.size === 1 ? [...leaving.keys()][0] : null };
}

const UNCATEGORIZED_WORDS = "Uncategorized";

function movesOf(groups: RuleMatchGroup[]): RuleMove[] {
  const counts = new Map<string, number>();
  for (const group of groups) {
    const from = isUncategorized(group.category) ? UNCATEGORIZED_WORDS : group.category!;
    counts.set(from, (counts.get(from) ?? 0) + Number(group.count));
  }
  return [...counts.entries()]
    .map(([from, count]) => ({ from, count }))
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from));
}

function commonDescriptions(groups: RuleMatchGroup[]): { shown: string[]; others: number } {
  const byKey = new Map<string, { description: string; count: number }>();
  for (const group of groups) {
    const seen = byKey.get(group.key);
    if (seen) seen.count += Number(group.count);
    else byKey.set(group.key, { description: group.description, count: Number(group.count) });
  }
  const sorted = [...byKey.values()].sort((a, b) => b.count - a.count || a.description.localeCompare(b.description));
  return { shown: sorted.slice(0, RULE_EXAMPLES_SHOWN).map((d) => d.description), others: Math.max(0, sorted.length - RULE_EXAMPLES_SHOWN) };
}

// Fewer charges than this read as chance, not a habit worth a rule (#2418 review: 3+); fixed, not a setting.
export const MIN_CHARGES_FOR_RULE = 3;

/** What To sort's Choose category asks for (#2480): the merchant's charges, and its pattern when Always is ticked */
export interface MerchantSortRequest {
  categoryId: number;
  ids: number[];
  pattern: string | null;
}

export interface UncategorizedMerchants {
  groups: MerchantGroup[];
  /** Rows the Uncategorized filter lists, including rows no rule can cover. */
  total: number;
}

export class CategoryRuleService {
  constructor(
    private readonly repo: CategoryRuleRepository,
    private readonly transactions: TransactionRepository,
    private readonly categories: CategoryService,
  ) {}

  async listRules(): Promise<CategoryRule[]> {
    return this.repo.list();
  }

  async getById(id: number): Promise<CategoryRule | null> {
    return this.repo.getById(id);
  }

  // The line and the list use the Transactions page's own Uncategorized filter (#854/#893).
  async uncategorizedCount(dateFrom?: string, dateTo?: string): Promise<number> {
    return this.transactions.countUncategorized(dateFrom, dateTo);
  }

  async uncategorizedMerchants(
    dateFrom?: string,
    dateTo?: string,
  ): Promise<UncategorizedMerchants> {
    const charges = await this.transactions.listUncategorizedCharges(dateFrom, dateTo);
    const groups = groupMerchantCharges(charges);
    const tallies = await this.repo.tallyPatternMatches(
      groups.map((group) => group.pattern).filter((pattern) => pattern !== ""),
    );
    return { groups: addMerchantBreadth(groups, tallies), total: charges.length };
  }

  // A merchant whose every charge sits in one category, no rule files it yet, and its rule would move no other charge: Make a rule (#2480).
  async ruleSuggestions(): Promise<Map<number, RuleSuggestion>> {
    const [rows, matcher, categories] = await Promise.all([
      this.transactions.countChargesByDescription(),
      this.getMatcher(),
      this.categories.getAllCategories(),
    ]);
    const idOf = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
    const suggestions = new Map<number, RuleSuggestion>();
    for (const group of groupByMerchant(rows, (row) => row.description, (row) => Number(row.count))) {
      const homes = new Set(group.members.map((row) => row.category ?? ""));
      const [home] = homes;
      const categoryId = idOf.get(home.toLowerCase());
      if (homes.size !== 1 || isUncategorized(home) || categoryId === undefined) continue;
      if (suggestions.has(categoryId) || group.count < MIN_CHARGES_FOR_RULE) continue;
      if (group.members.some((row) => matcher(row.description))) continue;
      if ((await this.repo.countMatches(group.pattern, categoryId)) > 0) continue;
      suggestions.set(categoryId, { pattern: group.pattern, charges: group.count });
    }
    return suggestions;
  }

  // Choose category (#2480): with Always the rule files first, then the merchant's charges it can't (set by hand) are filed too; one write.
  async sortMerchant(request: MerchantSortRequest): Promise<MerchantSort> {
    await this.requireRuleTarget(request.categoryId);
    const category = (await this.categories.getCategoryById(request.categoryId))!;
    const pattern = request.pattern === null ? null : await this.newRulePattern(request.pattern);
    const own = new Set(request.ids);
    return this.saving(pattern ?? "", request.categoryId, () =>
      this.repo.inTransaction(async () => {
        const ruleId = pattern === null ? null : await this.repo.create(pattern, request.categoryId);
        const applied = ruleId === null ? [] : await this.repo.applyToExisting(ruleId);
        const charges = await this.transactions.fileUncategorized(request.ids, category.name);
        const ruled = applied.filter((row) => own.has(row.id)).length;
        return { filed: ruled + charges.length, changed: applied.length - ruled, undo: { ruleId, charges } };
      }),
    );
  }

  // A pattern some rule already has needs no second rule: its charges are filed by hand.
  private async newRulePattern(pattern: string): Promise<string | null> {
    const trimmed = this.requirePattern(pattern);
    const key = matchKey(trimmed);
    return (await this.repo.list()).some((rule) => matchKey(rule.pattern) === key) ? null : trimmed;
  }

  // To sort's Undo: the hand-filed charges go back as they were, and the rule's rows with it; a rule removed since is skipped.
  async undoSort(categoryId: number, undo: MerchantSortUndo): Promise<{ restored: number }> {
    const category = await this.categories.getCategoryById(categoryId);
    if (!category) throw new NotFoundError("Category", categoryId);
    const rule = undo.ruleId === null ? null : await this.repo.getById(undo.ruleId);
    if (rule && rule.category_id !== categoryId) throw new ValidationError("That rule files into another category");
    return this.repo.inTransaction(async () => {
      let restored = await this.transactions.unfileCharges(undo.charges, category.name);
      if (rule) {
        restored += (await this.repo.undoApply(rule.id)).length;
        await this.repo.delete(rule.id);
      }
      return { restored };
    });
  }

  async listRulesWithCounts(): Promise<CategoryRuleWithCount[]> {
    return this.repo.listWithCounts();
  }

  async addRule(pattern: string, categoryId: number): Promise<CategoryRule> {
    const trimmed = this.requirePattern(pattern);
    const id = await this.saving(trimmed, categoryId, () =>
      this.repo.create(trimmed, categoryId),
    );
    return (await this.repo.getById(id))!;
  }

  async updateRule(
    id: number,
    pattern: string,
    categoryId: number,
  ): Promise<CategoryRule> {
    const trimmed = this.requirePattern(pattern);
    const changed = await this.saving(trimmed, categoryId, () =>
      this.repo.update(id, trimmed, categoryId),
    );
    if (changed === 0) throw new NotFoundError("Category rule", id);
    return (await this.repo.getById(id))!;
  }

  // How many rows the edit would move: 0 unless only the category changes, because a rule
  // that changes its pattern leaves the rows it set where they are (spec, Editing a rule).
  async countRowsToMoveOnEdit(
    id: number,
    pattern: string,
    categoryId: number,
  ): Promise<number> {
    const previous = await this.requireRule(id);
    const trimmed = this.requirePattern(pattern);
    if (!this.onlyCategoryChanged(previous, trimmed)) return 0;
    return this.repo.countRowsToMove(id, categoryId);
  }

  // Editing a rule (#770). The rows the rule set follow a new category only when the choice
  // is "move" and the match itself is unchanged; hand-set rows never move. `previous` is the
  // rule as it was, which is what a "Rule saved"-style Undo posts back.
  async editRule(
    id: number,
    pattern: string,
    categoryId: number,
    rows: RuleEditRowsChoice,
  ): Promise<RuleEditResult> {
    const previous = await this.requireRule(id);
    const trimmed = this.requirePattern(pattern);
    await this.requireRuleTarget(categoryId);
    if (rows !== "move" && rows !== "keep") {
      throw new ValidationError("rows must be 'move' or 'keep'");
    }
    const moveRows = rows === "move" && this.onlyCategoryChanged(previous, trimmed);
    const changed = await this.saving(trimmed, categoryId, () =>
      this.repo.editAndMove(id, trimmed, categoryId, moveRows),
    );
    return { rule: await this.requireRule(id), previous, moved: changed.length };
  }

  // Removal never moves transactions; `kept` is how many keep the category the rule gave them.
  async removeRule(id: number): Promise<{ rule: CategoryRule; kept: number }> {
    const rule = await this.repo.getById(id);
    if (!rule) throw new NotFoundError("Category rule", id);
    const kept = await this.repo.countRuleSet(id);
    await this.repo.delete(id);
    return { rule, kept };
  }

  async getMatcher(): Promise<CategoryRuleMatcher> {
    const rules = (await this.repo.list()).map(keyed);
    return (description) => {
      if (!description) return undefined;
      const text = matchKey(description);
      let winner: KeyedRule | undefined;
      for (const candidate of rules) {
        if (
          matchesKey(candidate.rule, candidate.key, text) &&
          (!winner || beats(candidate, winner))
        ) {
          winner = candidate;
        }
      }
      return winner?.rule;
    };
  }

  async countMatches(pattern: string, categoryId: number): Promise<number> {
    return this.repo.countMatches(pattern, categoryId);
  }

  // A rule written on its category (#2479): what it matches now and what Save would move, before Save.
  // ruleId is set when editing: only a category change moves the rule's own rows, as editRule does.
  async previewRule(pattern: string, categoryId: number, ruleId?: number): Promise<RulePreview> {
    const trimmed = this.requirePattern(pattern);
    const category = await this.categories.getCategoryById(categoryId);
    if (!category) throw new NotFoundError("Category", categoryId);
    const previous = ruleId === undefined ? undefined : await this.requireRule(ruleId);
    const groups = await this.repo.matchGroups(trimmed, ruleId);
    const governed = groups.filter((g) => g.source !== "user");
    const elsewhere = (g: RuleMatchGroup) => g.category !== category.name;
    const moving = previous
      ? this.onlyCategoryChanged(previous, trimmed) ? governed.filter((g) => g.source === "rule" && elsewhere(g)) : []
      : governed.filter((g) => g.source === "bank" && elsewhere(g));
    const sum = (list: RuleMatchGroup[]) => list.reduce((total, g) => total + Number(g.count), 0);
    const { shown, others } = commonDescriptions(governed);
    return {
      matches: sum(governed),
      descriptions: shown,
      otherDescriptions: others,
      firstDate: governed.length ? governed.map((g) => g.first_date).sort()[0] : null,
      lastDate: governed.length ? governed.map((g) => g.last_date).sort().at(-1)! : null,
      alreadyHere: sum(governed.filter((g) => !elsewhere(g))),
      moves: movesOf(moving),
      handSet: sum(groups.filter((g) => g.source === "user" && elsewhere(g))),
      categoryName: category.name,
    };
  }

  async applyToExisting(ruleId: number): Promise<RuleChangedRow[]> {
    return this.repo.applyToExisting(ruleId);
  }

  async undoApply(ruleId: number): Promise<RuleChangedRow[]> {
    return this.repo.undoApply(ruleId);
  }

  // The follow-up to a hand edit: null when there is nothing worth remembering.
  async getOffer(transactionId: number): Promise<RuleOffer | null> {
    const row = await this.repo.offerFor(transactionId);
    const description = row?.description?.trim();
    if (
      !row ||
      !description ||
      row.category_id === null ||
      row.category_name === null ||
      isUncategorized(row.category_name)
    ) {
      return null;
    }
    // The rule that set this row exists: offer to change it, not a second rule (#772).
    const winner = (await this.getMatcher())(description);
    const bucket = await this.bucketOf(row.category_id);
    if (winner) {
      if (winner.category_id === row.category_id) return null;
      return {
        variant: "change",
        transactionId,
        description,
        pattern: winner.pattern,
        categoryId: row.category_id,
        categoryName: row.category_name,
        // The move-count route's computation, pattern unchanged: the same SQL as the apply
        // (#770), so "N will change" is what changes. The row just edited is 'user' now,
        // so it is excluded.
        count: await this.countRowsToMoveOnEdit(winner.id, winner.pattern, row.category_id),
        handSetCount: 0,
        examples: [],
        coversEdited: true,
        ruleId: winner.id,
        bucket,
        bucketMove: summarizeBucketMove(
          await this.repo.outflowByBucketOnEdit(winner.id, row.category_id),
          bucket,
        ),
      };
    }
    return this.offerFor(
      transactionId,
      description,
      suggestRulePattern(description),
      row.category_id,
      row.category_name,
    );
  }

  // The bucket the picked category itself lands in, via the helper the Categories list reads.
  private async bucketOf(categoryId: number): Promise<OfferBucket | null> {
    const row = await this.repo.bucketFor(categoryId);
    if (!row) return null;
    const bucket = resolveEffectiveBucket(row);
    return bucket.kind === "bucket"
      ? { kind: "bucket", name: bucket.name, assumed: bucket.assumed }
      : bucket;
  }

  // The offer as the field's current text would make it, for the live count.
  async previewOffer(transactionId: number, pattern: string): Promise<RuleOffer> {
    const trimmed = this.requirePattern(pattern);
    const row = await this.repo.offerFor(transactionId);
    const description = row?.description?.trim();
    if (!row || !description || row.category_id === null || row.category_name === null) {
      throw new NotFoundError("Transaction", transactionId);
    }
    return this.offerFor(transactionId, description, trimmed, row.category_id, row.category_name);
  }

  private async offerFor(
    transactionId: number,
    description: string,
    pattern: string,
    categoryId: number,
    categoryName: string,
  ): Promise<RuleOffer> {
    const [count, handSetCount, examples, coversEdited] = await Promise.all([
      this.repo.countMatches(pattern, categoryId),
      this.repo.countHandSet(pattern, categoryId, transactionId),
      this.repo.matchingDescriptions(pattern, transactionId, RULE_EXAMPLES_SHOWN),
      this.repo.patternMatches(pattern, transactionId),
    ]);
    const bucket = await this.bucketOf(categoryId);
    return {
      variant: "new",
      transactionId,
      description,
      pattern,
      categoryId,
      categoryName,
      count,
      handSetCount,
      examples,
      coversEdited,
      bucket,
      bucketMove: summarizeBucketMove(await this.repo.outflowByBucket(pattern, categoryId), bucket),
    };
  }

  async saveAndApply(
    pattern: string,
    categoryId: number,
  ): Promise<{ rule: CategoryRule; changed: RuleChangedRow[] }> {
    const trimmed = this.requirePattern(pattern);
    await this.requireRuleTarget(categoryId);
    const { id, changed } = await this.saving(trimmed, categoryId, () =>
      this.repo.createAndApply(trimmed, categoryId),
    );
    return { rule: (await this.repo.getById(id))!, changed };
  }

  // Undo of any rule notice (#770 extends the "Rule saved" mechanism): without a snapshot it
  // is the old undo — rows back to the bank, rule deleted. With one, the same row restore
  // runs and the rule returns to the definition it had before the edit.
  async undoRule(
    ruleId: number,
    previous?: RuleUndoSnapshot,
  ): Promise<{ restored: RuleChangedRow[] }> {
    await this.requireRule(ruleId);
    if (!previous) {
      return { restored: await this.repo.undoAndDelete(ruleId) };
    }
    const pattern = this.requirePattern(previous.pattern);
    if (!Number.isInteger(previous.categoryId) || previous.categoryId < 1) {
      throw new ValidationError("Invalid categoryId");
    }
    let restored: RuleChangedRow[];
    try {
      restored = await this.repo.undoAndRestore(ruleId, {
        pattern,
        categoryId: previous.categoryId,
      });
    } catch (err) {
      // The restore can collide with a rule added after the edit, like any save can.
      const code = sqliteErrorCode(err);
      if (code === "SQLITE_CONSTRAINT_UNIQUE") {
        throw new ConflictError(`A rule for "${pattern}" already exists`);
      }
      if (code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
        throw new NotFoundError("Category", previous.categoryId);
      }
      throw err;
    }
    return { restored };
  }

  // An edit moves rows only when the pattern (and thus the match) carries over: case and
  // surrounding spaces do not change what a pattern matches, mirroring the SQL's LOWER(TRIM).
  private onlyCategoryChanged(previous: CategoryRule, pattern: string): boolean {
    return matchKey(previous.pattern) === matchKey(pattern);
  }

  private async requireRule(id: number): Promise<CategoryRule> {
    const rule = await this.repo.getById(id);
    if (!rule) throw new NotFoundError("Category rule", id);
    return rule;
  }

  private requirePattern(pattern: string): string {
    const trimmed = pattern?.trim() ?? "";
    if (!trimmed) throw new ValidationError("Pattern is required");
    return trimmed;
  }

  // A rule to "nothing" is not a thing to remember (CATEGORY_RULES_SPEC.md › The offer).
  private async requireRuleTarget(categoryId: number): Promise<void> {
    const category = await this.categories.getCategoryById(categoryId);
    if (!category) throw new NotFoundError("Category", categoryId);
    if (isUncategorized(category.name)) {
      throw new ValidationError('A rule can\'t point at "Uncategorized"');
    }
  }

  // The unique index is the duplicate check, so two concurrent saves can't both pass a lookup.
  private async saving<T>(
    pattern: string,
    categoryId: number,
    save: () => Promise<T>,
  ): Promise<T> {
    try {
      return await save();
    } catch (err) {
      const code = sqliteErrorCode(err);
      if (code === "SQLITE_CONSTRAINT_UNIQUE") {
        throw new ConflictError(`A rule for "${pattern}" already exists`);
      }
      if (code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
        throw new NotFoundError("Category", categoryId);
      }
      throw err;
    }
  }
}
