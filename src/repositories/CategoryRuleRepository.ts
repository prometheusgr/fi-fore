import {
  CategoryRule,
  CategoryRuleWithCount,
  RuleChangedRow,
} from "../models/CategoryRule";
import { BaseRepository, SqlParam } from "./BaseRepository";
import { EFFECTIVE_BUCKET_CTES, EFFECTIVE_BUCKET_ROWS_SQL } from "./effectiveBucketSql";
import { EffectiveBucketRow } from "../services/effectiveBucket";
import { INCOME_CATEGORIES_CTE, NOT_A_TRANSFER_LEG } from "../utils/CategoryClassificationUtils";
import { PatternTally } from "../utils/rulePattern";

const RULE_COLUMNS = `r.id, r.match_type, r.pattern, r.category_id, c.name AS category_name, r.created_at`;
const RULES_FROM = `FROM category_rules r JOIN categories c ON c.id = r.category_id`;
const SELECT_RULES = `SELECT ${RULE_COLUMNS} ${RULES_FROM}`;

// Contains uses instr, not LIKE: bank descriptions carry % and _, which LIKE reads as wildcards.
function ruleMatches(t: string, r: string): string {
  return `((${r}.match_type = 'exact'
      AND LOWER(TRIM(${t}.description)) = LOWER(TRIM(${r}.pattern)))
    OR (${r}.match_type = 'contains'
      AND instr(LOWER(${t}.description), LOWER(TRIM(${r}.pattern))) > 0))`;
}

// Longest pattern wins; on a tie exact beats contains, then the lower id; an edit never competes with its own stored pattern.
function ruleWins(t: string, r: string): string {
  return `NOT EXISTS (
    SELECT 1 FROM category_rules o
    WHERE o.id != ${r}.id AND ${ruleMatches(t, "o")}
      AND (LENGTH(TRIM(o.pattern)) > LENGTH(TRIM(${r}.pattern))
        OR (LENGTH(TRIM(o.pattern)) = LENGTH(TRIM(${r}.pattern))
          AND ((o.match_type = 'exact' AND ${r}.match_type != 'exact')
            OR (o.match_type = ${r}.match_type AND o.id < ${r}.id)))))`;
}

// The rules a transaction `t` obeys: the single definition of a match, shared by every count and apply.
const RULE_GOVERNS = `${ruleMatches("t", "r")} AND ${ruleWins("t", "r")}`;

// Shared by the count and the apply so "N transactions will change" is what the apply changes.
const RULE_FILES = `t.category_source = 'bank' AND ${RULE_GOVERNS}`;
const RULE_WOULD_CHANGE = `
  ${RULE_FILES}
  AND t.category IS NOT c.name`;

// The Matches now column's predicate: everything not set by hand that the rule governs.
const RULE_MATCHES_NOW = `t.category_source != 'user' AND ${RULE_GOVERNS}`;

// What a category edit moves: rows this rule set, that it still wins today, already sitting
// in a different category than the new one (nc). Hand-set rows are never in it. One
// definition, used verbatim by the count and by the apply, so "Change N" is N moved rows.
// `nc` is the proposed category; the rule (r) is still stored with its old quality, so the
// count taken before the apply reads the same table state and picks the same rows.
const RULE_EDIT_WOULD_MOVE = `
  r.id = ? AND nc.id = ?
  AND t.category_source = 'rule'
  AND ${RULE_GOVERNS}
  AND t.category IS NOT nc.name`;

// A rule not saved yet, as a row: newest, so it loses every tie it could lose by id.
const NEW_CONTAINS_RULE = `(SELECT 'contains' AS match_type, ? AS pattern, ${Number.MAX_SAFE_INTEGER} AS id) r`;

export interface RuleOfferRow {
  description: string | null;
  category_id: number | null;
  category_name: string | null;
}

// Spending of the rows a rule would move, by the bucket they count toward now. `rerouted` counts
// rows an override or an account default sends elsewhere, so their category's bucket is not theirs.
export interface BucketOutflowRow {
  bucket: string | null;
  income: number;
  outflow: number;
  rerouted: number;
}

// The charges a proposed rule governs, by description, category and who set it (#2479).
export interface RuleMatchGroup {
  description: string;
  key: string;
  category: string | null;
  source: string;
  count: number;
  first_date: string;
  last_date: string;
}

export class CategoryRuleRepository extends BaseRepository {
  // To sort files charges and makes a rule as one write, so its one Undo takes both back (#2480).
  async inTransaction<T>(write: () => Promise<T>): Promise<T> {
    return this.db.executeTransaction(write);
  }

  async list(): Promise<CategoryRule[]> {
    return this.allAsync<CategoryRule>(
      `${SELECT_RULES} ORDER BY LOWER(r.pattern), r.id;`,
    );
  }

  // Hand-set rows are the user's, so they are not the rule's to count.
  async listWithCounts(): Promise<CategoryRuleWithCount[]> {
    return this.allAsync<CategoryRuleWithCount>(
      `SELECT ${RULE_COLUMNS},
         (SELECT COUNT(*) FROM transactions t
          WHERE ${RULE_MATCHES_NOW}) AS matches_now
       ${RULES_FROM}
       ORDER BY LOWER(r.pattern), r.id;`,
    );
  }

  // The rows undoApply would put back: the ones this rule set and nobody has touched since.
  async countRuleSet(ruleId: number): Promise<number> {
    const row = await this.getAsync<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM transactions t
       JOIN category_rules r ON r.id = ?
       JOIN categories c ON c.id = r.category_id
       WHERE t.category_source = 'rule'
         AND ${RULE_GOVERNS}
         AND t.category = c.name;`,
      [ruleId],
    );
    return Number(row?.count ?? 0);
  }

  async getById(id: number): Promise<CategoryRule | null> {
    return this.getAsync<CategoryRule>(`${SELECT_RULES} WHERE r.id = ?;`, [id]);
  }

  async create(pattern: string, categoryId: number): Promise<number> {
    const row = await this.getAsync<{ id: number }>(
      `INSERT INTO category_rules (match_type, pattern, category_id)
       VALUES ('contains', ?, ?)
       RETURNING id;`,
      [pattern, categoryId],
    );
    return row!.id;
  }

  async update(id: number, pattern: string, categoryId: number): Promise<number> {
    return this.runAsync(
      `UPDATE category_rules SET pattern = ?, category_id = ? WHERE id = ?;`,
      [pattern, categoryId, id],
    );
  }

  async delete(id: number): Promise<number> {
    return this.runAsync(`DELETE FROM category_rules WHERE id = ?;`, [id]);
  }

  async countMatches(pattern: string, categoryId: number): Promise<number> {
    const row = await this.getAsync<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM transactions t, ${NEW_CONTAINS_RULE}
       JOIN categories c ON c.id = ?
       WHERE ${RULE_WOULD_CHANGE};`,
      [pattern, categoryId],
    );
    return Number(row?.count ?? 0);
  }

  // Every row each pattern would file, by distinct description, in one pass: RULE_FILES is
  // countMatches' predicate before the category is known (the repeat-merchant list, #904).
  async tallyPatternMatches(patterns: string[]): Promise<PatternTally[]> {
    if (patterns.length === 0) return [];
    return this.allAsync<PatternTally>(
      `WITH proposed AS (
         SELECT 'contains' AS match_type, value AS pattern, ${Number.MAX_SAFE_INTEGER} AS id
         FROM json_each(?))
       SELECT r.pattern AS pattern, MIN(TRIM(t.description)) AS description, COUNT(*) AS count
       FROM transactions t, proposed r
       WHERE ${RULE_FILES}
       GROUP BY r.pattern, LOWER(TRIM(t.description));`,
      [JSON.stringify(patterns)],
    );
  }

  // An edit keeps the stored rule's match type and id, so tie-breaks read as after Save.
  async matchGroups(pattern: string, ruleId?: number): Promise<RuleMatchGroup[]> {
    const proposed =
      ruleId === undefined
        ? NEW_CONTAINS_RULE
        : `(SELECT match_type, ? AS pattern, id FROM category_rules WHERE id = ?) r`;
    return this.allAsync<RuleMatchGroup>(
      `SELECT MIN(TRIM(t.description)) AS description, LOWER(TRIM(t.description)) AS key,
              t.category AS category, t.category_source AS source, COUNT(*) AS count,
              MIN(t.date) AS first_date, MAX(t.date) AS last_date
       FROM transactions t, ${proposed}
       WHERE ${RULE_GOVERNS}
       GROUP BY key, t.category, t.category_source;`,
      ruleId === undefined ? [pattern] : [pattern, ruleId],
    );
  }

  async bucketFor(categoryId: number): Promise<EffectiveBucketRow | null> {
    const row = await this.getAsync<EffectiveBucketRow>(
      `${EFFECTIVE_BUCKET_ROWS_SQL} WHERE c.id = ?;`,
      [categoryId],
    );
    return row ?? null;
  }

  // Same rows as countMatches: RULE_WOULD_CHANGE, so the amount is for the rows the count counts.
  async outflowByBucket(pattern: string, categoryId: number): Promise<BucketOutflowRow[]> {
    return this.outflowByBucketWhere(
      `transactions t, ${NEW_CONTAINS_RULE} JOIN categories c ON c.id = ?`,
      RULE_WOULD_CHANGE,
      [pattern, categoryId],
    );
  }

  // Same rows as countRowsToMove.
  async outflowByBucketOnEdit(ruleId: number, newCategoryId: number): Promise<BucketOutflowRow[]> {
    return this.outflowByBucketWhere(
      `transactions t, category_rules r, categories nc`,
      RULE_EDIT_WOULD_MOVE,
      [ruleId, newCategoryId],
    );
  }

  private async outflowByBucketWhere(
    from: string,
    where: string,
    params: SqlParam[],
  ): Promise<BucketOutflowRow[]> {
    return this.allAsync<BucketOutflowRow>(
      `WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
       SELECT rc.name AS bucket,
              fc.id IN (SELECT id FROM income_categories) AS income,
              COALESCE(SUM(-t.amount), 0) AS outflow,
              COALESCE(SUM(t.rule_category_override_id IS NOT NULL
                           OR a.default_rule_category_id IS NOT NULL), 0) AS rerouted
       FROM ${from}
       LEFT JOIN categories fc ON fc.name = t.category
       LEFT JOIN effective_mappings em ON em.original_category_id = fc.id
       LEFT JOIN rule_categories rc ON rc.id = em.mapped_rule_id
       LEFT JOIN accounts a ON a.id = t.account_id
       WHERE ${where} AND t.amount < 0 AND ${NOT_A_TRANSFER_LEG}
       GROUP BY rc.name, income;`,
      params,
    );
  }

  async offerFor(transactionId: number): Promise<RuleOfferRow | null> {
    return this.getAsync<RuleOfferRow>(
      `SELECT t.description, c.id AS category_id, c.name AS category_name
       FROM transactions t
       LEFT JOIN categories c ON c.name = t.category
       WHERE t.id = ?;`,
      [transactionId],
    );
  }

  async countHandSet(
    pattern: string,
    categoryId: number,
    excludeId: number,
  ): Promise<number> {
    const row = await this.getAsync<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM transactions t, ${NEW_CONTAINS_RULE}
       JOIN categories c ON c.id = ?
       WHERE t.category_source = 'user'
         AND t.id != ?
         AND ${RULE_GOVERNS}
         AND t.category IS NOT c.name;`,
      [pattern, categoryId, excludeId],
    );
    return Number(row?.count ?? 0);
  }

  // Most common first, case-insensitively distinct, the edited row's own description left out.
  async matchingDescriptions(
    pattern: string,
    excludeId: number,
    limit: number,
  ): Promise<string[]> {
    const rows = await this.allAsync<{ description: string }>(
      `SELECT MIN(TRIM(t.description)) AS description
       FROM transactions t, ${NEW_CONTAINS_RULE}
       WHERE ${RULE_GOVERNS}
         AND LOWER(TRIM(t.description)) IS NOT (
           SELECT LOWER(TRIM(description)) FROM transactions WHERE id = ?)
       GROUP BY LOWER(TRIM(t.description))
       ORDER BY COUNT(*) DESC, MIN(TRIM(t.description))
       LIMIT ?;`,
      [pattern, excludeId, limit],
    );
    return rows.map((row) => row.description);
  }

  async patternMatches(pattern: string, transactionId: number): Promise<boolean> {
    const row = await this.getAsync<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM transactions t, ${NEW_CONTAINS_RULE}
       WHERE t.id = ? AND ${ruleMatches("t", "r")};`,
      [pattern, transactionId],
    );
    return Number(row?.count ?? 0) > 0;
  }

  // One transaction, so a failed apply leaves no rule behind.
  async createAndApply(
    pattern: string,
    categoryId: number,
  ): Promise<{ id: number; changed: RuleChangedRow[] }> {
    return this.db.executeTransaction(async () => {
      const id = await this.create(pattern, categoryId);
      return { id, changed: await this.applyToExisting(id) };
    });
  }

  async undoAndDelete(ruleId: number): Promise<RuleChangedRow[]> {
    return this.db.executeTransaction(async () => {
      const restored = await this.undoApply(ruleId);
      await this.delete(ruleId);
      return restored;
    });
  }

  async applyToExisting(ruleId: number): Promise<RuleChangedRow[]> {
    return this.allAsync<RuleChangedRow>(
      `UPDATE transactions AS t
       SET category = c.name, category_source = 'rule', pre_rule_category = t.category
       FROM category_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.id = ? AND ${RULE_WOULD_CHANGE}
       RETURNING id, category;`,
      [ruleId],
    );
  }

  // AC3: this count and moveRuleSetRows below share RULE_EDIT_WOULD_MOVE verbatim, so
  // "Change N" is exactly what the apply moves.
  async countRowsToMove(ruleId: number, newCategoryId: number): Promise<number> {
    const row = await this.getAsync<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM transactions t, category_rules r, categories nc
       WHERE ${RULE_EDIT_WOULD_MOVE};`,
      [ruleId, newCategoryId],
    );
    return Number(row?.count ?? 0);
  }

  // pre_rule_category untouched: the bank's original value outlives the move (AC2).
  async moveRuleSetRows(
    ruleId: number,
    newCategoryId: number,
  ): Promise<RuleChangedRow[]> {
    return this.allAsync<RuleChangedRow>(
      `UPDATE transactions AS t
       SET category = nc.name
       FROM category_rules r, categories nc
       WHERE ${RULE_EDIT_WOULD_MOVE}
       RETURNING id, category;`,
      [ruleId, newCategoryId],
    );
  }

  // The rows move under the rule's stored definition, then the rule row changes; a failure
  // (duplicate pattern, missing category, vanished rule) rolls the whole edit back.
  async editAndMove(
    id: number,
    pattern: string,
    categoryId: number,
    moveRows: boolean,
  ): Promise<RuleChangedRow[]> {
    return this.db.executeTransaction(async () => {
      const moved = moveRows ? await this.moveRuleSetRows(id, categoryId) : [];
      const changed = await this.update(id, pattern, categoryId);
      if (changed === 0) throw new Error(`Category rule ${id} disappeared`);
      return moved;
    });
  }

  // Undo of an edit, extending the "Rule saved" mechanism: first the same undoApply step
  // (rows the rule set return to pre_rule_category, the bank's value, under the rule's
  // current definition), then the rule is restored instead of deleted.
  async undoAndRestore(
    ruleId: number,
    previous: { pattern: string; categoryId: number },
  ): Promise<RuleChangedRow[]> {
    return this.db.executeTransaction(async () => {
      const restored = await this.undoApply(ruleId);
      const changed = await this.update(ruleId, previous.pattern, previous.categoryId);
      if (changed === 0) throw new Error(`Category rule ${ruleId} disappeared`);
      return restored;
    });
  }

  // The 'rule' rows this rule governs, in its category, are the ones it set.
  // Rows applied before migration 048 have no pre_rule_category, so they fall back to the bank's spelling.
  async undoApply(ruleId: number): Promise<RuleChangedRow[]> {
    return this.allAsync<RuleChangedRow>(
      `UPDATE transactions AS t
       SET category = COALESCE(
             t.pre_rule_category,
             (SELECT name FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(t.original_category))),
             t.original_category),
           pre_rule_category = NULL,
           category_source = 'bank'
       FROM category_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.id = ?
         AND t.category_source = 'rule'
         AND ${RULE_GOVERNS}
         AND t.category = c.name
       RETURNING id, category;`,
      [ruleId],
    );
  }
}
