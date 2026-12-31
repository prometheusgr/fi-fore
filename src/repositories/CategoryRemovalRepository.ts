import { BaseRepository } from "./BaseRepository";
import { CategoryMappingCache } from "../database/CategoryMappingCache";
import { DatabaseManager } from "../database/DatabaseManager";
import { NotFoundError } from "../errors/AppError";
import type { CategoryMergeUndo, DeletedCategory, FoldedNote, MergeChildren } from "../models/CategoriesPage";
import { NOTE_MERGE_SEPARATOR } from "./noteMerge";

const IDS = "(SELECT value FROM json_each(?))";
// The category and every category above it; UNION stops on a loop rather than spinning.
const SELF_AND_ANCESTORS = `(WITH RECURSIVE up(id) AS (SELECT ? UNION SELECT c.parent_id FROM categories c JOIN up ON c.id = up.id WHERE c.parent_id IS NOT NULL) SELECT id FROM up)`;

interface NoteRow {
  id: number;
  month: string;
  notes: string | null;
  is_source: number;
}

function joinNotes(rows: NoteRow[]): string {
  return rows
    .map((row) => row.notes ?? "")
    .filter((text) => text.trim().length > 0)
    .join(NOTE_MERGE_SEPARATOR);
}

interface Source {
  id: number;
  name: string;
  parent_id: number | null;
  sort_order: number;
}

/** Delete, merge and their Undos, each one transaction with the bucket cache (#2478, #2520) */
export class CategoryRemovalRepository extends BaseRepository {
  private mappingCache: CategoryMappingCache;

  constructor(dbManager?: DatabaseManager) {
    super(dbManager);
    this.mappingCache = new CategoryMappingCache(this.db);
  }

  async deleteWithBucket(id: number): Promise<void> {
    await this.db.executeTransaction(async () => {
      await this.removeCategory(id);
      await this.mappingCache.rebuildCacheInTransaction();
    });
  }

  async restore(deleted: DeletedCategory): Promise<number> {
    return this.db.executeTransaction(async () => {
      const id = await this.insertRestored(deleted);
      await this.mappingCache.rebuildCacheInTransaction();
      return id;
    });
  }

  async merge(source: Source, targetId: number, children: MergeChildren): Promise<CategoryMergeUndo> {
    return this.db.executeTransaction(async () => {
      const target = await this.nameOf(targetId);
      const undo: CategoryMergeUndo = {
        category: {
          name: source.name,
          parentId: source.parent_id,
          sortOrder: source.sort_order,
          mapping: await this.ownBucket(source.id),
        },
        targetId,
        childParentId: children === "target" ? targetId : source.parent_id,
        transactionIds: await this.renameRows("transactions", "category", source.name, target),
        preRuleIds: await this.renameRows("transactions", "pre_rule_category", source.name, target),
        forecastIds: await this.renameRows("forecasts", "category", source.name, target),
        ruleIds: await this.idsOf("UPDATE category_rules SET category_id = ? WHERE category_id = ? RETURNING id;", [targetId, source.id]),
        accountIds: await this.idsOf("UPDATE accounts SET default_category_id = ? WHERE default_category_id = ? RETURNING id;", [targetId, source.id]),
        childIds: await this.idsOf("UPDATE categories SET parent_id = ? WHERE parent_id = ? RETURNING id;", [
          children === "target" ? targetId : source.parent_id,
          source.id,
        ]),
        ...(await this.foldNotes(source.name, target)),
      };
      await this.removeCategory(source.id);
      await this.mappingCache.rebuildCacheInTransaction();
      return undo;
    });
  }

  async undoMerge(undo: CategoryMergeUndo): Promise<number> {
    return this.db.executeTransaction(async () => {
      const target = await this.nameOf(undo.targetId);
      const id = await this.insertRestored(undo.category);
      const name = undo.category.name;
      await this.renameBack("transactions", "category", undo.transactionIds, target, name);
      await this.renameBack("transactions", "pre_rule_category", undo.preRuleIds, target, name);
      await this.renameBack("forecasts", "category", undo.forecastIds, target, name);
      await this.runAsync(`UPDATE category_rules SET category_id = ? WHERE category_id = ? AND id IN ${IDS};`, [id, undo.targetId, JSON.stringify(undo.ruleIds)]);
      await this.runAsync(`UPDATE accounts SET default_category_id = ? WHERE default_category_id = ? AND id IN ${IDS};`, [id, undo.targetId, JSON.stringify(undo.accountIds)]);
      await this.childrenBack(id, undo);
      await this.renameBack("category_reconciliation_notes", "category", undo.noteIds, target, name);
      for (const note of undo.foldedNotes) await this.unfoldNote(note, target, name);
      await this.mappingCache.rebuildCacheInTransaction();
      return id;
    });
  }

  private async nameOf(id: number): Promise<string> {
    const row = await this.getAsync<{ name: string }>("SELECT name FROM categories WHERE id = ?;", [id]);
    if (!row) throw new NotFoundError("Category", id);
    return row.name;
  }

  // Only children still where the merge put them, and never one the restored category sits under.
  private async childrenBack(id: number, undo: CategoryMergeUndo): Promise<void> {
    await this.runAsync(
      `UPDATE categories SET parent_id = ? WHERE id IN ${IDS} AND parent_id IS ? AND id NOT IN ${SELF_AND_ANCESTORS};`,
      [id, JSON.stringify(undo.childIds), undo.childParentId, id],
    );
  }

  private async ownBucket(id: number): Promise<DeletedCategory["mapping"]> {
    const row = await this.getAsync<{ rule_category_id: number; assumed: number }>(
      "SELECT rule_category_id, assumed FROM category_rule_mappings WHERE category_id = ? ORDER BY id LIMIT 1;",
      [id],
    );
    return row ? { ruleCategoryId: Number(row.rule_category_id), assumed: Number(row.assumed) === 1 } : null;
  }

  // No foreign key on mappings: a reused id would otherwise inherit the removed category's bucket.
  private async removeCategory(id: number): Promise<void> {
    await this.runAsync("DELETE FROM category_rule_mappings WHERE category_id = ?;", [id]);
    await this.runAsync("DELETE FROM categories WHERE id = ?;", [id]);
  }

  private async insertRestored(deleted: DeletedCategory): Promise<number> {
    const [row] = await this.allAsync<{ id: number }>(
      `INSERT INTO categories (name, parent_id, sort_order, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) RETURNING id;`,
      [deleted.name, deleted.parentId, deleted.sortOrder],
    );
    const id = Number(row.id);
    if (deleted.mapping) {
      await this.runAsync("INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed) VALUES (?, ?, ?);", [
        id,
        deleted.mapping.ruleCategoryId,
        deleted.mapping.assumed ? 1 : 0,
      ]);
    }
    return id;
  }

  private async idsOf(sql: string, params: (string | number | null)[]): Promise<number[]> {
    return (await this.allAsync<{ id: number }>(sql, params)).map((row) => Number(row.id));
  }

  // The LOWER(TRIM(...)) match a rename propagates by (#536).
  private renameRows(table: string, column: string, from: string, to: string): Promise<number[]> {
    return this.idsOf(`UPDATE ${table} SET ${column} = ? WHERE LOWER(TRIM(${column})) = LOWER(TRIM(?)) RETURNING id;`, [to, from]);
  }

  // Only rows still on the target go back; one re-filed since stays where the user put it.
  private async renameBack(table: string, column: string, ids: number[], from: string, to: string): Promise<void> {
    await this.runAsync(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ? AND id IN ${IDS};`, [to, from, JSON.stringify(ids)]);
  }

  // UNIQUE(month, category): a month with several notes keeps one, the target's text first (#580).
  private async foldNotes(from: string, to: string): Promise<{ noteIds: number[]; foldedNotes: FoldedNote[] }> {
    const rows = await this.allAsync<NoteRow>(
      `SELECT id, month, notes, LOWER(TRIM(category)) = LOWER(TRIM(?)) AS is_source
       FROM category_reconciliation_notes
       WHERE LOWER(TRIM(category)) IN (LOWER(TRIM(?)), LOWER(TRIM(?)))
         AND month IN (SELECT month FROM category_reconciliation_notes WHERE LOWER(TRIM(category)) = LOWER(TRIM(?)))
       ORDER BY month, is_source, category = ? DESC, id;`,
      [from, from, to, from, to],
    );
    const byMonth = new Map<string, NoteRow[]>();
    for (const row of rows) byMonth.set(row.month, [...(byMonth.get(row.month) ?? []), row]);
    const noteIds: number[] = [];
    const foldedNotes: FoldedNote[] = [];
    for (const [month, notes] of byMonth) {
      if (notes.length === 1) {
        await this.runAsync("UPDATE category_reconciliation_notes SET category = ? WHERE id = ?;", [to, notes[0].id]);
        noteIds.push(Number(notes[0].id));
        continue;
      }
      foldedNotes.push(await this.foldMonth(month, notes, to));
    }
    return { noteIds, foldedNotes };
  }

  private async foldMonth(month: string, notes: NoteRow[], to: string): Promise<FoldedNote> {
    const [kept, ...rest] = notes;
    const targetRows = notes.filter((row) => !Number(row.is_source));
    const keptNotes = joinNotes(notes);
    for (const row of rest) await this.runAsync("DELETE FROM category_reconciliation_notes WHERE id = ?;", [row.id]);
    await this.runAsync("UPDATE category_reconciliation_notes SET category = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;", [
      to,
      keptNotes,
      kept.id,
    ]);
    return {
      month,
      keptId: Number(kept.id),
      keptNotes,
      targetNotes: targetRows.length > 0 ? joinNotes(targetRows) : null,
      sourceNotes: joinNotes(notes.filter((row) => Number(row.is_source))),
    };
  }

  // A kept note edited since stays as the user left it; the merged category gets its own text back either way.
  private async unfoldNote(note: FoldedNote, target: string, name: string): Promise<void> {
    const unchanged = `id = ? AND category = ? AND notes IS ?`;
    if (note.targetNotes === null) {
      await this.runAsync(`DELETE FROM category_reconciliation_notes WHERE ${unchanged};`, [note.keptId, target, note.keptNotes]);
    } else {
      await this.runAsync(`UPDATE category_reconciliation_notes SET notes = ?, updated_at = CURRENT_TIMESTAMP WHERE ${unchanged};`, [
        note.targetNotes,
        note.keptId,
        target,
        note.keptNotes,
      ]);
    }
    await this.runAsync(
      "INSERT INTO category_reconciliation_notes (month, category, notes) VALUES (?, ?, ?) ON CONFLICT(month, category) DO NOTHING;",
      [note.month, name, note.sourceNotes],
    );
  }
}
