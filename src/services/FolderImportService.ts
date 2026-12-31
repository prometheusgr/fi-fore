import fs from "fs";
import path from "path";
import { CsvImportService, importReadFile } from "./CsvImportService";
import type { TransactionService } from "./TransactionService";
import type { ImportBatchService } from "./ImportBatchService";
import type { ImportRoute } from "../models/AccountUpdate";
import type { PendingImportAccounts } from "../models/AccountMatch";
import type { ImportResult } from "../models/Transaction";

const ARCHIVE_DIR = "archive";

/** A CSV file of the folder; content is null when it couldn't be opened */
export interface FolderCsvFile {
  filename: string;
  content: string | null;
}

/** A file whose Rows check the user saw: what Import imports for it */
export interface CheckedFolderFile {
  filename: string;
  standardCsv: string;
  route: ImportRoute | null;
  accountIds: number[];
  pending?: PendingImportAccounts;
  importAnywayRows: number[];
}

/** The folder's import as one: the counts a single file's notice shows, one batch for Undo, and what became of each file */
export interface FolderImportOutcome {
  added: number;
  assigned: number;
  duplicates: number;
  invalid: number;
  categorizedByRules: number;
  filedByAccountDefault: number;
  uncategorized: number;
  historyCount: number;
  importedFrom?: string;
  importedTo?: string;
  importBatchId?: number;
  accountIds: number[];
  archived: string[];
  failed: string[];
}

function sum(results: ImportResult[], pick: (r: ImportResult) => number | undefined): number {
  return results.reduce((total, r) => total + (pick(r) ?? 0), 0);
}

function earliest(days: Array<string | undefined>): string | undefined {
  return days.filter((d): d is string => !!d).sort()[0];
}

function latest(days: Array<string | undefined>): string | undefined {
  return days.filter((d): d is string => !!d).sort().pop();
}

/** A folder of CSV files on this machine (#2476): read for the steps, imported as one batch, archived once read. */
export class FolderImportService {
  constructor(
    private importService: CsvImportService,
    private transactionService: TransactionService,
    private importBatchService: ImportBatchService,
  ) {}

  isFolder(folderPath: string): boolean {
    const resolved = path.resolve(folderPath);
    return fs.existsSync(resolved) && fs.statSync(resolved).isDirectory();
  }

  /** The folder's CSV files, by name */
  read(folderPath: string): FolderCsvFile[] {
    const folder = path.resolve(folderPath);
    return this.csvFilesIn(folder).map((filename) => {
      try {
        return { filename, content: fs.readFileSync(path.join(folder, filename), "utf8") };
      } catch (_) {
        return { filename, content: null };
      }
    });
  }

  /** Imports each checked file, moves the ones read to archive/, and gathers their batches into one */
  async importChecked(folderPath: string, files: CheckedFolderFile[]): Promise<FolderImportOutcome> {
    const folder = path.resolve(folderPath);
    const results: ImportResult[] = [];
    const accountIds = new Set<number>();
    const archived: string[] = [];
    const failed: string[] = [];
    for (const file of files) {
      const imported = await this.importFile(file);
      if (!imported) {
        failed.push(file.filename);
        continue;
      }
      imported.accountIds.forEach((id) => accountIds.add(id));
      results.push(imported.result);
      if (this.archive(folder, file.filename)) archived.push(file.filename);
    }
    const batches = results.map((r) => r.importBatchId).filter((id): id is number => id !== undefined);
    return {
      added: sum(results, (r) => r.count),
      assigned: sum(results, (r) => r.assignedCount),
      duplicates: sum(results, (r) => r.duplicatesFound),
      invalid: sum(results, (r) => r.invalidRecords),
      categorizedByRules: sum(results, (r) => r.categorizedByRules),
      filedByAccountDefault: sum(results, (r) => r.filedByAccountDefault),
      uncategorized: sum(results, (r) => r.uncategorized),
      historyCount: sum(results, (r) => r.historyCount),
      importedFrom: earliest(results.map((r) => r.importedFrom)),
      importedTo: latest(results.map((r) => r.importedTo)),
      importBatchId: await this.importBatchService.merge(batches),
      accountIds: [...accountIds],
      archived,
      failed,
    };
  }

  // A file that throws fails alone, so the files before it keep their one Undo.
  private async importFile(file: CheckedFolderFile): Promise<{ result: ImportResult; accountIds: number[] } | undefined> {
    let added: number[];
    let result: ImportResult;
    try {
      added = file.pending ? await this.importService.createPendingAccounts(file.pending) : [];
      result = await this.transactionService.importTransactions(file.standardCsv, {
        assignBlankAccounts: true,
        importAnywayRows: file.importAnywayRows,
      });
    } catch (error) {
      console.error(`Folder import of ${file.filename} failed:`, error);
      return undefined;
    }
    if (!importReadFile(result)) return undefined;
    const accountIds = [...new Set([...file.accountIds, ...added])];
    await this.recordAccounts(file, accountIds);
    return { result, accountIds };
  }

  // The rows are in by now; a failed note of when the account was last imported mustn't drop them from the Undo.
  private async recordAccounts(file: CheckedFolderFile, accountIds: number[]): Promise<void> {
    try {
      await this.importService.recordImportedAccounts(file.standardCsv, accountIds, file.route);
    } catch (error) {
      console.error(`Folder import couldn't record the accounts of ${file.filename}:`, error);
    }
  }

  private csvFilesIn(folder: string): string[] {
    return fs.readdirSync(folder).filter((f) => f.toLowerCase().endsWith(".csv")).sort();
  }

  /** Only a CSV the folder listing returns is moved; a failed move leaves the file in place. */
  private archive(folder: string, filename: string): boolean {
    try {
      if (!this.csvFilesIn(folder).includes(filename)) return false;
      const archiveDir = path.join(folder, ARCHIVE_DIR);
      if (!fs.existsSync(archiveDir)) fs.mkdirSync(archiveDir);
      fs.renameSync(path.join(folder, filename), path.join(archiveDir, filename));
      return true;
    } catch (_) {
      return false;
    }
  }
}
