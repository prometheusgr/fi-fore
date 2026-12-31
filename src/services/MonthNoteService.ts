import { ValidationError } from "../errors/AppError";
import { MONTH_NOTE_MAX_LENGTH } from "../models/MonthNote";
import type { MonthNoteRepository } from "../repositories/MonthNoteRepository";

/** The household's note for a month (#2632); an empty note is no note */
export class MonthNoteService {
  constructor(private readonly repository: Pick<MonthNoteRepository, "find" | "upsert" | "remove">) {}

  async noteOf(month: string): Promise<string> {
    return (await this.repository.find(month)) ?? "";
  }

  async save(month: string, text: string): Promise<void> {
    const note = text.replace(/\r\n/g, "\n").trim();
    if (note.length > MONTH_NOTE_MAX_LENGTH) throw new ValidationError(`Keep the note to ${MONTH_NOTE_MAX_LENGTH} characters.`);
    if (note === "") await this.repository.remove(month);
    else await this.repository.upsert(month, note);
  }
}
