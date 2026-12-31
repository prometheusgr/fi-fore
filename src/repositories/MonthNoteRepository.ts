import { BaseRepository } from "./BaseRepository";

export class MonthNoteRepository extends BaseRepository {
  async find(month: string): Promise<string | null> {
    const rows = await this.allAsync<{ note: string }>("SELECT note FROM month_notes WHERE month = ?", [month]);
    return rows.length ? rows[0].note : null;
  }

  async upsert(month: string, note: string): Promise<void> {
    await this.runAsync(
      `INSERT INTO month_notes (month, note) VALUES (?, ?)
       ON CONFLICT(month) DO UPDATE SET note = excluded.note, updated_at = CURRENT_TIMESTAMP`,
      [month, note],
    );
  }

  async remove(month: string): Promise<void> {
    await this.runAsync("DELETE FROM month_notes WHERE month = ?", [month]);
  }
}
