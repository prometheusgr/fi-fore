import { ReconciliationRepository } from "../repositories/ReconciliationRepository";

/** Service responsible for managing category-level notes in reconciliation */
export class CategoryNoteService {
  private reconciliationRepo: ReconciliationRepository;

  constructor(reconciliationRepo: ReconciliationRepository) {
    this.reconciliationRepo = reconciliationRepo;
  }

  /** Get all category notes for a specific month */
  async getCategoryNotesByMonth(
    month: string,
  ): Promise<Array<{ category: string; notes: string; month: string }>> {
    return this.reconciliationRepo.getCategoryNotesByMonth(month);
  }

  /** Create or update a category note */
  async upsertCategoryNote(
    month: string,
    category: string,
    notes: string,
  ): Promise<{ category: string; notes: string; month: string }> {
    return this.reconciliationRepo.upsertCategoryNote(month, category, notes);
  }

  /** Delete a category note */
  async deleteCategoryNote(month: string, category: string): Promise<void> {
    return this.reconciliationRepo.deleteCategoryNote(month, category);
  }
}
