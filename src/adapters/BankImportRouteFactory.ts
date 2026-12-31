import { Router, Request, Response, NextFunction } from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import { servicesFor } from "../core/requestServices";
import { Features } from "../config/features";
import { setCachedCsv, getCachedCsvFile, deleteCachedCsv } from "./csvUploadCache";
import { ValidationError } from "../errors/AppError";
import type { ImportRoute } from "../models/AccountUpdate";
import { BLANK_ACCOUNTS_ASSIGN } from "../models/Transaction";
import { BankBrowserEntry } from "../views/BankBrowserView";
import { DownloadSetup, downloadSetup } from "../views/helpers/BankBrowserHelpers";
import { generateImportHubView, parseImportOption, ImportHubViewData } from "../views/ImportHubView";
import { generateBankDownloadView } from "../views/BankDownloadView";
import { isRegisteredBankDownload } from "../utils/bankDownloadPath";
import { isHtmxRequest } from "../utils/htmxResponse";
import { generateImportResult, generateImportNextSteps, generateImportError } from "../views/ImportResultView";
import { CsvImportService, importReadFile } from "../services/CsvImportService";
import type { FolderImportService } from "../services/FolderImportService";
import { type FolderFile, folderResultLines } from "../views/import/FolderImportView";
import { setCachedFolder, deleteCachedFolder } from "./folderImportCache";
import { folderFileAnywayName } from "../views/import/ImportRowsStep";
import {
  type FlowFile,
  folderFlowFile,
  postedFlow,
  postedFolder,
  renderFolderNext,
  renderFolderSkipped,
  renderAppliedColumns,
  renderForgotten,
  renderMatchesForgotten,
  renderNextStep,
  renderStepTo,
} from "./ImportFlowSteps";
import type { ImportFlow } from "../views/import/ImportSteps";

// The result replaces the whole flow: the Import page's steps, or the bank browser's.
const IMPORT_FLOW_TARGET = "closest .import-flow";
const SESSION_EXPIRED_MESSAGE = "This file is no longer open. Choose it again.";
const FOLDER_DESKTOP_ONLY = "Folder import is available only in the desktop app.";

function importServiceFor(req: Request): CsvImportService {
  return servicesFor(req).get("csvImportService");
}

function folderServiceFor(req: Request): FolderImportService {
  return servicesFor(req).get("folderImportService");
}

function positiveId(raw: unknown): number | undefined {
  const id = parseInt(String(raw ?? ""), 10);
  return id > 0 ? id : undefined;
}

/** BankImportRouteFactory */
function postedRowNumbers(value: unknown): number[] {
  return [value].flat().map(Number).filter((n) => Number.isInteger(n) && n > 0);
}

export class BankImportRouteFactory {
  private static upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 50 * 1024 * 1024,
      files: 1,
    },
  });

  /** Resolve the standalone mode from feature flag and query override */
  private static resolveStandaloneMode(req: Request): boolean {
    // The Import window's hx-vals repeat the flag on GETs whose URL already carries it (#874).
    const queryStandalone = [req.query.standalone].flat();
    if (queryStandalone.some((value) => typeof value === "string")) {
      return queryStandalone.includes("true");
    }
    return Features.IMPORTER_STANDALONE_UI;
  }

  /** An htmx swap into the window's #main; a history restore swaps into <body>, so it needs the shell (#874). */
  private static isSwapIntoImportWindow(req: Request, standalone: boolean): boolean {
    return standalone && isHtmxRequest(req) && req.get("HX-History-Restore-Request") !== "true";
  }

  /** The Import window's HTMX posts all carry standalone=true (hx-vals on its #main), whatever their URL (#509). */
  private static isPostedFromImportWindow(req: Request): boolean {
    return req.body?.standalone === "true";
  }

  /** GET /import: step 1 of a file, or the bank browser or SimpleFIN's setup (#2473). */
  private static async getMainPage(req: Request, res: Response): Promise<void> {
    const standalone = this.resolveStandaloneMode(req);
    const windowSwap = this.isSwapIntoImportWindow(req, standalone);
    const option = parseImportOption(req.query.option);
    const { browserAccounts, setup } = await this.loadBrowserAccounts(req);

    if (option === "download") {
      res.send(
        generateBankDownloadView({
          browserAccounts,
          setup,
          activeBankId: this.activeBankId(req, browserAccounts),
          standalone,
          windowSwap,
        }),
      );
      return;
    }

    const [simpleFin, batchImportFolder, history] = await Promise.all([
      this.loadSimpleFinState(req),
      servicesFor(req).get("userPreferenceService").getPreference("batch_import_folder").catch(() => null),
      this.loadHistoryTarget(req),
    ]);
    res.send(
      generateImportHubView({
        option,
        accounts: browserAccounts.map((entry) => entry.account),
        standalone,
        windowSwap,
        serverMode: !isFolderImportAvailable(req),
        downloadSetup: setup,
        simpleFin,
        batchImportFolder: batchImportFolder ?? undefined,
        history,
        selectedAccountId: positiveId(req.query.select),
      }),
    );
  }

  /** Add older history (#1113) opens Import with ?account=; an account with no rows has nothing to extend. */
  private static async loadHistoryTarget(req: Request): Promise<ImportHubViewData["history"]> {
    const accountId = positiveId(req.query.account);
    if (!accountId) return undefined;
    const ranges = await servicesFor(req).get("transactionService").getHistoryRanges();
    const range = ranges[accountId];
    return range ? { accountId, earliest: range.earliest } : undefined;
  }

  private static async loadSimpleFinState(req: Request): Promise<ImportHubViewData["simpleFin"]> {
    const simpleFin = servicesFor(req).get("simpleFinSyncService");
    const [connected, connections, usage, unlinkedCount] = await Promise.all([
      simpleFin.isConnectedOrLinked(),
      servicesFor(req).get("bankLiveConnectionService").getAll(),
      simpleFin.getUsage(),
      simpleFin.getUnlinkedCount(),
    ]);
    return { connected, connections, usage, unlinkedCount, sample: req.isSampleHousehold === true };
  }

  private static async loadBrowserAccounts(
    req: Request,
  ): Promise<{ browserAccounts: BankBrowserEntry[]; setup: DownloadSetup }> {
    const [accounts, allBanks] = await Promise.all([
      servicesFor(req).get("accountService").getAllAccounts(),
      servicesFor(req).get("bankService").getAllBanks(),
    ]);
    const browserAccounts = accounts.map((account) => ({
      account,
      bank:
        account.bank_id != null
          ? allBanks.find((b) => b.id === account.bank_id) || null
          : null,
      mapping: null,
    }));
    return { browserAccounts, setup: downloadSetup(allBanks, accounts) };
  }

  /** The bank tab to open first: ?bank=, else the bank of the account in ?account= (#2395). */
  private static activeBankId(req: Request, entries: BankBrowserEntry[]): number | undefined {
    const bankId = parseInt(String(req.query.bank), 10);
    if (!Number.isNaN(bankId)) return bankId;
    const accountId = parseInt(String(req.query.account), 10);
    return entries.find((entry) => entry.account.id === accountId)?.bank?.id;
  }

  /** The old entry page: callers that still link /bank-import land on the hub, window flag kept. */
  private static redirectToHub(req: Request, res: Response): void {
    const query = new URLSearchParams();
    for (const key of ["standalone", "option"]) {
      const value = req.query[key];
      if (typeof value === "string") query.set(key, value);
    }
    const search = query.toString();
    res.redirect(302, `/api/import${search ? `?${search}` : ""}`);
  }

  /** The file a step is on; a step posted after the cache let it go asks for the file again. */
  private static flowFile(req: Request, flow: ImportFlow): FlowFile {
    if (flow.folder) {
      if (!isFolderImportAvailable(req)) throw new ValidationError(FOLDER_DESKTOP_ONLY);
      return folderFlowFile(req, flow.folder);
    }
    const cached = getCachedCsvFile(req, flow.sessionId);
    if (!flow.sessionId || !cached?.content) throw new ValidationError(SESSION_EXPIRED_MESSAGE);
    return { ...cached, sessionId: flow.sessionId };
  }

  private static startFlow(req: Request, content: string, filename: string, route: ImportRoute): { file: FlowFile; flow: ImportFlow } {
    const sessionId = setCachedCsv(req, content, "csv", route);
    return {
      file: { content, route, sessionId },
      flow: {
        sessionId,
        filename,
        accountId: positiveId(req.body.accountId),
        historyAccountId: positiveId(req.body.historyAccountId),
        asked: ["file"],
      },
    };
  }

  /** POST /bank-import/detect-mapping: the file is chosen, so go to the first step fi-fore can't answer. */
  private static async detectMapping(req: Request, res: Response): Promise<void> {
    if (!req.file) throw new ValidationError("Choose a file to import.");
    const content = req.file.buffer.toString("utf8");
    if (!content.trim()) throw new ValidationError("That file is empty. Download it from your bank again.");
    const { file, flow } = this.startFlow(req, content, req.file.originalname, "upload");
    res.send(await renderNextStep(req, file, flow));
  }

  /** POST /bank-import/step: Back, Change and Next, with the file kept. */
  private static async step(req: Request, res: Response): Promise<void> {
    const flow = postedFlow(req);
    res.send(await renderStepTo(req, this.flowFile(req, flow), flow, String(req.body.to ?? "")));
  }

  /** POST /bank-import/apply-mapping: Columns' Next, or the Accounts match's. */
  private static async applyMapping(req: Request, res: Response): Promise<void> {
    const flow = postedFlow(req);
    res.send(await renderAppliedColumns(req, this.flowFile(req, flow), flow));
  }

  /** POST /bank-import/forget-mapping: drop the kept columns, then choose them again. */
  private static async forgetMapping(req: Request, res: Response): Promise<void> {
    const flow = postedFlow(req);
    const file = this.flowFile(req, flow);
    res.send(await renderForgotten(req, file, flow, positiveId(req.body.mappingId) ?? 0));
  }

  /** POST /bank-import/forget-matches: drop the remembered accounts, then ask Accounts again (#2474). */
  private static async forgetMatches(req: Request, res: Response): Promise<void> {
    const flow = postedFlow(req);
    const file = this.flowFile(req, flow);
    res.send(await renderMatchesForgotten(req, file, flow, positiveId(req.body.mappingId) ?? 0));
  }

  /** POST /bank-import/import */
  private static async importTransactions(req: Request, res: Response): Promise<void> {
    const sessionId = String(req.body.sessionId ?? "");
    const cached = sessionId ? getCachedCsvFile(req, sessionId) : undefined;
    if (!cached?.content) {
      res.send(generateImportError(SESSION_EXPIRED_MESSAGE));
      return;
    }
    const { content: csvContent, route, pending } = cached;

    try {
      const added = pending ? await importServiceFor(req).createPendingAccounts(pending) : [];
      const accountIds = [...new Set([...this.postedAccountIds(req.body.accountId), ...added])];
      const result = await servicesFor(req).get("transactionService").importTransactions(csvContent, {
        assignBlankAccounts: req.body.blankAccounts === BLANK_ACCOUNTS_ASSIGN,
        importAnywayRows: postedRowNumbers(req.body.importAnyway),
      });
      if (!importReadFile(result)) {
        res.send(generateImportError(result.message, await importServiceFor(req).describeInvalidRows(csvContent)));
        return;
      }
      await importServiceFor(req).recordImportedAccounts(csvContent, accountIds, route);
      // Kept on failure so the check's Import button can retry (#341).
      deleteCachedCsv(req, sessionId);
      res.set({ "HX-Retarget": IMPORT_FLOW_TARGET, "HX-Reswap": "innerHTML" });
      res.send(
        generateImportResult({
          added: result.count || 0,
          assigned: result.assignedCount || 0,
          categorizedByRules: result.categorizedByRules || 0,
          filedByAccountDefault: result.filedByAccountDefault || 0,
          uncategorized: result.uncategorized || 0,
          importedFrom: result.importedFrom,
          importedTo: result.importedTo,
          historyCount: result.historyCount ?? 0,
          recurringCount: await this.countRecurringProposals(req),
          importBatchId: result.importBatchId,
          duplicates: result.duplicatesFound || 0,
          invalid: result.invalidRecords || 0,
          accountNames: await this.accountNames(req, accountIds),
          standalone: this.isPostedFromImportWindow(req),
        }),
      );
    } catch (err) {
      console.error("Bank import error:", err);
      res.send(generateImportError("Error importing transactions. Please try again."));
    }
  }

  private static async accountNames(req: Request, accountIds: number[]): Promise<string[]> {
    const accounts = await servicesFor(req).get("accountService").getAllAccounts();
    return accountIds.flatMap((id) => accounts.find((a) => a.id === id)?.name ?? []);
  }

  // The proposals page lists them anyway, so a failed count leaves the line out instead of failing the import (#507).
  private static async countRecurringProposals(req: Request): Promise<number> {
    try {
      return (await servicesFor(req).get("recurringProposalService").proposals()).length;
    } catch (err) {
      console.error("Counting recurring proposals failed (non-fatal):", err);
      return 0;
    }
  }

  /** POST /bank-import/touch-imported: nothing new, so the accounts count as checked today. */
  private static async touchImported(req: Request, res: Response): Promise<void> {
    const accountService = servicesFor(req).get("accountService");
    for (const accountId of this.postedAccountIds(req.body.accountId)) {
      await accountService.touchLastImportedAt(accountId);
    }
    res.send(
      `<div class="alert alert-success" role="status" data-testid="import-checked">Checked. Nothing new, so your accounts are up to date.</div>${generateImportNextSteps(this.isPostedFromImportWindow(req))}`,
    );
  }

  /** POST /bank-import/process-download: a file the bank browser saved starts the same steps. */
  private static async processDownload(req: Request, res: Response): Promise<void> {
    const { filePath, filename } = req.body;
    if (typeof filePath !== "string" || !filePath) throw new ValidationError("Missing file path.");
    const resolvedFilePath = path.resolve(filePath);
    if (!isRegisteredBankDownload(resolvedFilePath)) throw new ValidationError("Invalid file path location.");

    let content: string;
    try {
      content = fs.readFileSync(resolvedFilePath, "utf8");
    } catch {
      throw new ValidationError(`Could not read downloaded file: ${String(filename)}`);
    }
    if (!content.trim()) throw new ValidationError("Downloaded file is empty.");

    const { file, flow } = this.startFlow(req, content, String(filename ?? ""), "bank-browser");
    res.send(await renderNextStep(req, file, flow));

    // Deleted only on success so a failed attempt can be retried; the CSV now lives in the session cache.
    try {
      fs.rmSync(resolvedFilePath, { force: true });
    } catch (cleanupErr) {
      console.warn("Could not delete processed bank download:", cleanupErr);
    }
  }

  /** GET /bank-import/mappings/:accountId */
  private static async getMapping(
    req: Request,
    res: Response,
  ): Promise<void> {
    try {
      const mappingService = servicesFor(req).get("csvMappingService");
      const accountId = req.params.accountId;
      if (!accountId || typeof accountId !== "string") {
        res.status(400).json({ error: "Invalid account ID" });
        return;
      }
      const mapping = await mappingService.getMappingForAccount(
        parseInt(accountId, 10),
      );
      res.json(mapping);
    } catch (err) {
      console.error("Get mapping error:", err);
      res.status(500).json({ error: "Failed to get mapping" });
    }
  }

  /** DELETE /bank-import/mappings/:id */
  private static async deleteMapping(
    req: Request,
    res: Response,
  ): Promise<void> {
    try {
      const mappingService = servicesFor(req).get("csvMappingService");
      const id = req.params.id;
      if (!id || typeof id !== "string") {
        res.status(400).send("<div class='error'>Invalid mapping ID.</div>");
        return;
      }
      await mappingService.deleteMapping(parseInt(id, 10));
      res.send("");
    } catch (err) {
      console.error("Delete mapping error:", err);
      res
        .status(500)
        .send("<div class='error'>Failed to delete mapping.</div>");
    }
  }

  private static postedAccountIds(raw: unknown): number[] {
    const values = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
    return [
      ...new Set(values.map((v) => parseInt(String(v), 10)).filter((id) => id > 0)),
    ];
  }

  /** POST /bank-import/batch-folder: each CSV file of the folder goes through the steps, from the first (#2476) */
  private static async batchFolderScan(req: Request, res: Response): Promise<void> {
    const { folderPath } = req.body;
    if (!folderPath || typeof folderPath !== "string") throw new ValidationError("Choose a folder first.");
    const folderService = folderServiceFor(req);
    if (!folderService.isFolder(folderPath)) throw new ValidationError("That folder can't be found.");

    try {
      await servicesFor(req).get("userPreferenceService").setPreference("batch_import_folder", folderPath);
    } catch (_) { /* non-fatal */ }

    const read = folderService.read(folderPath);
    if (read.length === 0) throw new ValidationError("No CSV files found in that folder.");
    const files: FolderFile[] = read.map(({ filename, content }) => ({
      filename,
      content,
      state: content?.trim() ? "waiting" : "skipped",
    }));
    const id = setCachedFolder(req, { folderPath: path.resolve(folderPath), files });
    res.set({ "HX-Retarget": IMPORT_FLOW_TARGET, "HX-Reswap": "innerHTML" });
    res.send(await renderFolderNext(req, id));
  }

  /** POST /bank-import/batch-folder/skip: leave this file out, go on with the next */
  private static async batchFolderSkip(req: Request, res: Response): Promise<void> {
    const flow = postedFlow(req);
    if (!flow.folder) throw new ValidationError(SESSION_EXPIRED_MESSAGE);
    res.send(await renderFolderSkipped(req, flow.folder));
  }

  /** POST /bank-import/batch-folder/import: every checked file, as one import with one Undo */
  private static async batchFolderImport(req: Request, res: Response): Promise<void> {
    const folderId = String(req.body.flowFolder ?? "");
    const folder = postedFolder(req, folderId);
    // Taken out before importing, so a second Import of the same folder finds it gone.
    deleteCachedFolder(req, folderId);
    const checked = folder.files.flatMap((file, index) =>
      file.state === "checked" && file.check
        ? [{ filename: file.filename, ...file.check, importAnywayRows: postedRowNumbers(req.body[folderFileAnywayName(index)]) }]
        : [],
    );
    const outcome = await folderServiceFor(req).importChecked(folder.folderPath, checked);
    res.send(
      generateImportResult({
        added: outcome.added,
        assigned: outcome.assigned,
        categorizedByRules: outcome.categorizedByRules,
        filedByAccountDefault: outcome.filedByAccountDefault,
        uncategorized: outcome.uncategorized,
        importedFrom: outcome.importedFrom,
        importedTo: outcome.importedTo,
        historyCount: outcome.historyCount,
        recurringCount: await this.countRecurringProposals(req),
        importBatchId: outcome.importBatchId,
        duplicates: outcome.duplicates,
        invalid: outcome.invalid,
        accountNames: await this.accountNames(req, outcome.accountIds),
        standalone: this.isPostedFromImportWindow(req),
        notes: folderResultLines(path.basename(folder.folderPath), outcome.archived, outcome.failed),
      }),
    );
  }

  static attachRoutes(router: Router): void {
    router.get("/import", (req, res) => this.getMainPage(req, res));
    router.get("/bank-import", (req, res) => this.redirectToHub(req, res));
    router.post("/bank-import/detect-mapping", this.upload.single("file"), (req, res) => this.detectMapping(req, res));
    router.post("/bank-import/step", (req, res) => this.step(req, res));
    router.post("/bank-import/apply-mapping", (req, res) => this.applyMapping(req, res));
    router.post("/bank-import/forget-mapping", (req, res) => this.forgetMapping(req, res));
    router.post("/bank-import/forget-matches", (req, res) => this.forgetMatches(req, res));
    router.post("/bank-import/import", (req, res) => this.importTransactions(req, res));
    router.post("/bank-import/touch-imported", (req, res) => this.touchImported(req, res));
    router.post("/bank-import/process-download", (req, res) => this.processDownload(req, res));
    router.get("/bank-import/mappings/:accountId", (req, res) => this.getMapping(req, res));
    router.delete("/bank-import/mappings/:id", (req, res) => this.deleteMapping(req, res));
    router.post("/bank-import/batch-folder", refuseFolderImportOnServer, (req, res) =>
      this.batchFolderScan(req, res),
    );
    router.post("/bank-import/batch-folder/skip", refuseFolderImportOnServer, (req, res) => this.batchFolderSkip(req, res));
    router.post("/bank-import/batch-folder/import", refuseFolderImportOnServer, (req, res) =>
      this.batchFolderImport(req, res),
    );
  }
}

// The folder is a path on the machine running the server: the user's own only on desktop.
export function isFolderImportAvailable(req: Request): boolean {
  return !Features.SERVER_MODE && !req.householdId;
}

function refuseFolderImportOnServer(req: Request, res: Response, next: NextFunction): void {
  if (isFolderImportAvailable(req)) return next();
  res.status(404).send(`<div class="alert alert-error">Folder import is available only in the desktop app.</div>`);
}
