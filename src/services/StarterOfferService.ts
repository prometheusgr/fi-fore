import { CategoryService } from "./CategoryService";
import { UserPreferenceService } from "./UserPreferenceService";
import { StarterOfferRepository } from "../repositories/StarterOfferRepository";
import { CategoryRepository } from "../repositories/CategoryRepository";
import { CategoryWithPath } from "../models/Category";
import { StarterApplyResult, StarterOffer, StarterOfferLine, StarterOfferSkip } from "../models/StarterOffer";
import {
  STARTER_CHANGES,
  STARTER_DEFAULTS_VERSION,
  STARTER_DEFAULTS_VERSION_KEY,
  STARTER_NEW_PARENTS,
  StarterChange,
  bucketKey,
  defaultBucketFor,
} from "./defaultCategoryBuckets";
import { categoryNameKey, trimSpaces } from "../utils/categoryNameKey";

const NO_FOLLOWS = { transactions: 0, forecasts: 0, rules: 0, notes: 0 };

interface Household {
  byKey: Map<string, CategoryWithPath>;
  byId: Map<number, CategoryWithPath>;
  expenseId: number;
  budgetKeys: Set<string>;
}

type Outcome = { line: StarterOfferLine } | { skip: StarterOfferSkip } | null;

/**
 * Plans the starter changes an existing household can be offered (#933) and applies the checked ones (#934).
 * plan() is read-only; apply() and keep() are the only writes.
 */
export class StarterOfferService {
  constructor(
    private categoryService: CategoryService,
    private userPreferenceService: UserPreferenceService,
    private repository: StarterOfferRepository,
    private categoryRepository: CategoryRepository,
  ) {}

  // Records the current version without changing a category.
  async keep(): Promise<void> {
    await this.recordVersion();
  }

  /** One transaction: recompute the plan, act on its lines among the posted keys, rebuild the bucket cache, write the version */
  async apply(keys: string[]): Promise<StarterApplyResult> {
    const result = await this.repository.inTransaction(async () => {
      const offer = await this.plan();
      const posted = new Set(keys.map(categoryNameKey));
      const planned = new Set(offer.lines.map(({ key }) => key));
      const applied = offer.lines.filter(({ key }) => posted.has(key));

      const bucketIds = await this.repository.activeBucketIds();
      const createdParents: number[] = [];
      for (const line of applied) await this.applyLine(line, bucketIds, createdParents);
      for (const parentId of createdParents) await this.assumeSharedBucket(parentId);

      await this.repository.rebuildBucketCache();
      await this.recordVersion();
      return {
        applied,
        skipped: offer.skipped,
        unknown: [...new Set(keys)].filter((key) => !planned.has(categoryNameKey(key))),
      };
    });
    this.categoryService.clearCache();
    return result;
  }

  private async recordVersion(): Promise<void> {
    await this.userPreferenceService.setPreference(STARTER_DEFAULTS_VERSION_KEY, String(STARTER_DEFAULTS_VERSION));
  }

  private async applyLine(line: StarterOfferLine, bucketIds: Map<string, number>, createdParents: number[]): Promise<void> {
    const parentId = await this.parentFor(line, createdParents);
    if (line.kind === "add") {
      const id = await this.categoryRepository.insertCategoryInTransaction(line.to, parentId);
      const ruleCategoryId = line.bucket === null ? undefined : bucketIds.get(bucketKey(line.bucket));
      // An active rule missing the bucket leaves the category unassigned, as seeding does.
      if (ruleCategoryId !== undefined) await this.repository.assumeBucket(id, ruleCategoryId);
      return;
    }
    const id = await this.repository.categoryIdByName(line.from!);
    if (id === null) throw new Error(`Starter offer: ${line.from} disappeared during apply`);
    await this.categoryRepository.renameAndMoveInTransaction(id, line.to, parentId);
  }

  // A household's own category named like the parent is used as it is; only a missing one this version introduces is created.
  // For top-level categories (parent is null), returns the expense root.
  private async parentFor(line: StarterOfferLine, createdParents: number[]): Promise<number> {
    if (!line.parent) {
      const expenseId = await this.repository.expenseRootId();
      if (expenseId === null) throw new Error("Starter offer: expense root not found");
      return expenseId;
    }
    const existing = await this.repository.categoryIdByName(line.parent);
    if (existing !== null) return existing;
    const expenseId = await this.repository.expenseRootId();
    if (!line.createsParent || expenseId === null) throw new Error(`Starter offer: ${line.parent} cannot be created`);
    const created = await this.categoryRepository.insertCategoryInTransaction(line.parent, expenseId);
    createdParents.push(created);
    return created;
  }

  // A created parent gets a bucket only when every child already has one and they agree; an unmapped child would otherwise inherit it and move the ratio.
  private async assumeSharedBucket(parentId: number): Promise<void> {
    const [first, ...rest] = await this.repository.childBucketIds(parentId);
    if (first == null || rest.some((id) => id !== first)) return;
    await this.repository.assumeBucket(parentId, first);
  }

  async plan(): Promise<StarterOffer> {
    const stored = await this.userPreferenceService.getStarterDefaultsVersion();
    const offer: StarterOffer = { version: STARTER_DEFAULTS_VERSION, lines: [], skipped: [], noticeCount: 0 };
    if (stored >= STARTER_DEFAULTS_VERSION) return offer;

    const household = await this.loadHousehold();
    if (!household) return offer;

    for (const change of STARTER_CHANGES.filter(({ version }) => version > stored)) {
      const outcome = await this.planChange(change, household);
      if (outcome && "line" in outcome) offer.lines.push(outcome.line);
      else if (outcome) offer.skipped.push(outcome.skip);
    }
    offer.noticeCount = offer.lines.some(({ kind }) => kind !== "add") ? offer.lines.length : 0;
    return offer;
  }

  private async loadHousehold(): Promise<Household | null> {
    const [categories, budgetKeys] = await Promise.all([
      this.categoryService.getAllCategoriesWithBuckets(),
      this.repository.categoryForecastKeys(),
    ]);
    const expense = categories.find(({ parent_id, name }) => parent_id === null && categoryNameKey(name) === "expense");
    if (!expense) return null;
    return {
      byKey: new Map(categories.map((category) => [categoryNameKey(category.name), category])),
      byId: new Map(categories.map((category) => [category.id, category])),
      expenseId: expense.id,
      budgetKeys,
    };
  }

  private async planChange(change: StarterChange, household: Household): Promise<Outcome> {
    const target = change.kind === "rename" ? change.to : change.name;
    const existing = household.byKey.get(categoryNameKey(target));

    // Only a source still where the starter list put it is ours to offer; a renamed one is not found, never guessed.
    const sourceName = change.kind === "rename" ? change.from : change.kind === "move" ? change.name : null;
    const source = sourceName === null ? null : household.byKey.get(categoryNameKey(sourceName));
    if (sourceName !== null && (!source || source.parent_id !== household.expenseId)) return null;
    if (source && change.kind === "rename" && existing && existing.id !== source.id) {
      return { skip: { name: source.name, reason: `${trimSpaces(existing.name)} already exists` } };
    }
    if (!source && existing) return null;

    const parent = change.parent ? household.byKey.get(categoryNameKey(change.parent)) : null;
    if (change.parent && !parent && !STARTER_NEW_PARENTS[change.version]?.includes(change.parent)) {
      return { skip: { name: source?.name ?? target, reason: `${change.parent} was removed` } };
    }
    if (source && parent && this.isSelfOrAncestor(source.id, parent, household)) {
      return { skip: { name: source.name, reason: `${source.name} already contains ${parent.name}` } };
    }

    const effective = source?.effectiveBucket;
    return {
      line: {
        key: categoryNameKey(target),
        kind: change.kind,
        from: source?.name ?? null,
        to: target,
        parent: parent?.name ?? change.parent ?? null,
        createsParent: !parent && change.parent !== null,
        bucket: source ? (effective?.kind === "bucket" ? effective.name : null) : defaultBucketFor(target),
        follows: source && change.kind === "rename" ? await this.repository.followCounts(source.id, source.name) : NO_FOLLOWS,
        coveredByBudgetOf: parent && household.budgetKeys.has(categoryNameKey(parent.name)) ? parent.name : null,
      },
    };
  }

  // Moving a category under its own descendant would cut it off from the tree.
  private isSelfOrAncestor(id: number, node: CategoryWithPath, household: Household): boolean {
    for (let current: CategoryWithPath | undefined = node; current; current = household.byId.get(current.parent_id ?? -1)) {
      if (current.id === id) return true;
    }
    return false;
  }
}
