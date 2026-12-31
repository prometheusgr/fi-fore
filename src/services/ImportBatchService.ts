import type { ImportBatchRepository, ImportUndoResult } from "../repositories/ImportBatchRepository";
import type { BankAnchorKeeper } from "./TransactionService";
import { NotFoundError } from "../errors/AppError";

/** Undo for a file import (#1114): its rows go, rows the user touched since stay. */
export class ImportBatchService {
  constructor(
    private readonly batches: ImportBatchRepository,
    private readonly bankAnchors?: BankAnchorKeeper,
  ) {}

  /** A folder's file imports as one batch, the first; none when no file added rows (#2476). */
  async merge(batchIds: number[]): Promise<number | undefined> {
    const [target, ...others] = batchIds;
    if (target === undefined) return undefined;
    await this.batches.mergeInto(target, others);
    return target;
  }

  async undo(batchId: number): Promise<ImportUndoResult> {
    const batch = await this.batches.getBatch(batchId);
    if (!batch) throw new NotFoundError("Import", batchId);
    const remove = () => this.batches.removeUntouched(batchId);
    // Rows leaving a bank-anchored account move its opening back, as landing them moved it (#1989).
    return this.bankAnchors ? this.bankAnchors.keepingBankAnchors(remove) : remove();
  }
}
