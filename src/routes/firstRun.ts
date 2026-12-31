/**
 * First-run: how fi-fore works (#2298), then connect your bank (#795) or drop a CSV (#508), see your 50/30/20 ratio.
 *
 * The ratio is computed from actuals, so it is the one thing a new household can
 * see before it has a forecast. This router is that path:
 *
 *   GET  /first-run          the start page: explore first, how it works, the ways in (#2298)
 *   GET  /first-run/connect  connect your bank; its token, mapping and sync steps are the
 *                            live-connections routes, tagged surface=first-run
 *   POST /first-run/skip     mark onboarding complete, open Days
 *   GET  /first-run/csv      drop a CSV
 *   POST /first-run/upload   detect columns, confirm the mapping
 *   POST /first-run/import   import, then show the ratio + one next step
 *
 * The CSV path reuses the existing importer end to end (CsvMappingService detection, the
 * ImporterOrchestrator's apply-mapping/preview, TransactionService.importTransactions)
 * rather than parsing anything a second time. The only new thing is the ordering:
 * no forecast, no account picker, no dashboard tour.
 *
 * Data-loss guarantees carried over from 0.8.0: a file that does not parse cleanly
 * writes nothing at all (no silent partial import), re-uploading the same file
 * creates no duplicates, and the ratio page states what was imported.
 */

import { Router, Request, Response } from "express";
import multer from "multer";
import { Features } from "../config/features";
import { servicesFor } from "../core/requestServices";
import { HOME_URL, PREF_HOW_IT_WORKS_SEEN } from "./onboarding";
import { AccountService } from "../services/AccountService";
import { importReadFile } from "../services/CsvImportService";
import { CsvMappingService } from "../services/CsvMappingService";
import { TransactionService } from "../services/TransactionService";
import { BudgetRuleService } from "../services/BudgetRuleService";
import { UserPreferenceService } from "../services/UserPreferenceService";
import { AccountType } from "../models/Account";
import { previewRowStatus } from "../models/Transaction";
import type { PreviewResult } from "../models/Transaction";
import { setCachedCsv, getCachedCsv, deleteCachedCsv } from "../adapters/csvUploadCache";
import { SimpleFinSyncResult } from "../services/SimpleFinSyncService";
import { AppError, isUserFacing } from "../errors/AppError";
import { plural } from "../views/BaseView";
import { generateLiveConnectionsContent, generateSimpleFinMapping } from "../views/LiveConnectionsView";
import {
  generateFirstRunConnectPage,
  generateFirstRunMappingPage,
  generateFirstRunRatioContent,
  generateFirstRunRatioPage,
  generateFirstRunUploadPage,
} from "../views/FirstRunView";
import { renderStartPage } from "../views/HowItWorksView";

/** The services this router needs; tests pass their own set. */
export interface FirstRunServices {
  accountService: AccountService;
  csvMappingService: CsvMappingService;
  transactionService: TransactionService;
  budgetRuleService: BudgetRuleService;
  userPreferenceService: UserPreferenceService;
}

interface ColumnRoles {
  date: number | null;
  description: number[];
  amount: number | null;
  debit: number | null;
  credit: number | null;
  typeIndicator: number | null;
  category: number | null;
  balance: number | null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
});

const SESSION_EXPIRED =
  "That upload expired before it was imported. Drop the file in again — nothing was written.";

function optionalIndex(value: unknown): number | null {
  const parsed = parseInt(String(value ?? ""), 10);
  return Number.isNaN(parsed) || parsed < 0 ? null : parsed;
}

/** Reads the role the mapping screen posted for each column. */
function rolesFromBody(req: Request, columnCount: number): ColumnRoles {
  const roles: ColumnRoles = {
    date: null,
    description: [],
    amount: null,
    debit: null,
    credit: null,
    typeIndicator: null,
    category: null,
    balance: null,
  };

  for (let i = 0; i < columnCount; i++) {
    switch (req.body[`role_${i}`]) {
      case "date":
        roles.date = i;
        break;
      case "description":
        roles.description.push(i);
        break;
      case "amount":
        roles.amount = i;
        break;
      case "debit":
        roles.debit = i;
        break;
      case "credit":
        roles.credit = i;
        break;
      case "type_indicator":
        roles.typeIndicator = i;
        break;
      case "category":
        roles.category = i;
        break;
      case "balance":
        roles.balance = i;
        break;
    }
  }

  return roles;
}

/** Why a role set cannot be read as transactions, in words a household can act on. */
function mappingProblems(roles: ColumnRoles): string[] {
  const problems: string[] = [];
  if (roles.date === null) problems.push("We could not find a date column.");
  if (roles.amount === null && (roles.debit === null || roles.credit === null)) {
    problems.push(
      "We need either one amount column, or a money-in column and a money-out column.",
    );
  }
  if (roles.description.length === 0) {
    problems.push("We could not find a description (or payee) column.");
  }
  return problems;
}

/** Up to five unreadable rows, as "Row 3: ... so it was left alone". */
function describeUnreadableRows(preview: PreviewResult): string[] {
  return preview.transactions
    .filter((transaction) => previewRowStatus(transaction) === "invalid")
    .slice(0, 5)
    .map((transaction) => {
      const reasons = transaction.issues
        .filter((issue) => issue.type === "error")
        .map((issue) => issue.message)
        .join("; ");
      return `Row ${transaction.row}: ${reasons || "could not be read"}.`;
    });
}

function monthsIn(preview: PreviewResult): string[] {
  const months = new Set<string>();
  for (const transaction of preview.transactions) {
    if (previewRowStatus(transaction) === "invalid") continue;
    const month = String(transaction.date ?? "").slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(month)) months.add(month);
  }
  return [...months].sort();
}

// Marks onboarding complete: the ratio page's one next step is a Days page that must not bounce back here.
export async function renderFirstRunSynced(req: Request, result: SimpleFinSyncResult): Promise<string> {
  const services = servicesFor(req);
  const budgetRuleService = services.get("budgetRuleService");
  const accountService = services.get("accountService");

  const synced = result.accounts.filter((account) => account.status === "connected" || account.imported > 0);
  const failedIds = new Set(
    result.accounts.filter((account) => !synced.includes(account)).map((account) => account.accountId),
  );
  const failedAccounts = (await accountService.getAllAccounts())
    .filter((account) => failedIds.has(account.id))
    .map((account) => account.name);

  const from = result.window?.from.slice(0, 7) ?? "";
  const to = result.window?.to.slice(0, 7) ?? "";
  const months = (await budgetRuleService.getAvailableMonths()).filter((month) => month >= from && month <= to);
  const ratio = months.length > 0 ? await budgetRuleService.getRatioForMonths(months) : null;

  await services
    .get("userPreferenceService")
    .setPreference("onboarding_completed", "true")
    .catch((error) => console.warn("Could not mark onboarding complete:", error));

  return generateFirstRunRatioContent({
    ratio,
    planMonth: months[months.length - 1] ?? null,
    source: {
      kind: "sync",
      transactions: result.accounts.reduce((sum, account) => sum + account.imported, 0),
      accounts: synced.length,
      failedAccounts,
      skipped: result.accounts.reduce((sum, account) => sum + account.invalid, 0),
    },
  });
}

function userFacingDetails(err: unknown): string[] {
  return isUserFacing(err) ? [err.message] : [];
}

function sendImportFailure(res: Response, err: unknown, importedCount: number | undefined): void {
  if (importedCount !== undefined) {
    res.status(500).send(
      generateFirstRunUploadPage({
        error: {
          message: `${plural(importedCount, "transaction", "transactions")} imported, but we could not finish working out your ratio.`,
          details: [...userFacingDetails(err), "Open the Check-in page from the menu — your rows are there."],
        },
      }),
    );
    return;
  }
  res.status(400).send(
    generateFirstRunUploadPage({
      error: {
        message: "The import stopped before it finished. Nothing was written.",
        details: userFacingDetails(err),
      },
    }),
  );
}

export function createFirstRunRouter(overrides?: FirstRunServices): Router {
  const router = Router();

  const servicesOf = (req: Request): FirstRunServices =>
    overrides ?? {
      accountService: servicesFor(req).get("accountService"),
      csvMappingService: servicesFor(req).get("csvMappingService"),
      transactionService: servicesFor(req).get("transactionService"),
      budgetRuleService: servicesFor(req).get("budgetRuleService"),
      userPreferenceService:
        servicesFor(req).get("userPreferenceService"),
    };

  // A used token can't be claimed again, so a reload after Connect resumes at the mapping.
  const unlessConnected = (page: (req: Request) => Promise<string> | string) => async (req: Request, res: Response) => {
    const simpleFin = servicesFor(req).get("simpleFinSyncService");
    if (!(await simpleFin.isConnected())) {
      res.send(await page(req));
      return;
    }
    try {
      const accounts = await servicesOf(req).accountService.getAllAccounts();
      const mapping = await simpleFin.buildMapping(accounts);
      res.send(generateFirstRunConnectPage({ resume: generateSimpleFinMapping(mapping, "first-run") }));
    } catch (err) {
      console.error("First-run account list error:", err instanceof Error ? err.name : typeof err);
      const errorMessage =
        err instanceof AppError ? err.message : "Couldn't list your SimpleFIN accounts. Try again.";
      res.send(
        generateFirstRunConnectPage({
          resume: generateLiveConnectionsContent({ connected: true, connections: [], surface: "first-run", errorMessage }),
        }),
      );
    }
  };

  router.get("/", unlessConnected(async (req) => {
    const { accountService, userPreferenceService } = servicesOf(req);
    await userPreferenceService.setPreferenceIfAbsent(PREF_HOW_IT_WORKS_SEEN, "true");
    return renderStartPage({ hasAccounts: await accountService.hasAnyAccounts(), onServer: Features.SERVER_MODE });
  }));

  router.get("/connect", unlessConnected(() => generateFirstRunConnectPage()));

  /** POST /first-run/skip — onboarding is done; Getting Started on Home picks up. */
  router.post("/skip", async (req: Request, res: Response) => {
    try {
      await servicesOf(req).userPreferenceService.setPreference("onboarding_completed", "true");
      res.redirect(303, HOME_URL);
    } catch (err) {
      console.error("First-run skip error:", err);
      res.status(500).send("Could not skip setup. Try again.");
    }
  });

  /** GET /first-run/csv — the CSV path, one text link away from Connect your bank. */
  router.get("/csv", (_req: Request, res: Response) => {
    res.send(generateFirstRunUploadPage());
  });

  /** POST /first-run/upload — read the file, detect the columns, confirm them */
  router.post(
    "/upload",
    upload.single("file"),
    async (req: Request, res: Response) => {
      try {
        if (!req.file) {
          res
            .status(400)
            .send(generateFirstRunUploadPage({ error: { message: "Choose a CSV file first." } }));
          return;
        }

        const csvContent = req.file.buffer.toString("utf8");
        if (!csvContent.trim()) {
          res.status(400).send(
            generateFirstRunUploadPage({
              error: { message: "That file is empty.", details: ["Export a month of transactions and try again."] },
            }),
          );
          return;
        }

        const mappingService = servicesOf(req).csvMappingService;
        const detected = mappingService.detectMapping(csvContent);
        const roles: ColumnRoles = {
          date: detected.columns.find((column) => column.role === "date")?.index ?? null,
          description: detected.columns
            .filter((column) => column.role === "description")
            .map((column) => column.index),
          amount: detected.columns.find((column) => column.role === "amount")?.index ?? null,
          debit: detected.columns.find((column) => column.role === "debit")?.index ?? null,
          credit: detected.columns.find((column) => column.role === "credit")?.index ?? null,
          typeIndicator:
            detected.columns.find((column) => column.role === "type_indicator")?.index ?? null,
          category: detected.columns.find((column) => column.role === "category")?.index ?? null,
          balance: detected.columns.find((column) => column.role === "balance")?.index ?? null,
        };
        const problems = mappingProblems(roles);
        if (problems.length > 0) {
          const headers = detected.headerRow?.length
            ? `We saw these columns: ${detected.headerRow.join(", ")}.`
            : "The first row of the file did not look like column headers.";
          res.status(400).send(
            generateFirstRunUploadPage({
              error: {
                message: "We could not read this file as bank transactions.",
                details: [...problems, headers],
              },
            }),
          );
          return;
        }

        const accountName = String(req.body.accountName ?? "").trim() || "Checking";
        const accountType = String(req.body.accountType ?? "") as AccountType;
        if (!Object.values(AccountType).includes(accountType)) {
          res.status(400).send(
            generateFirstRunUploadPage({ error: { message: "Choose an account type." } }),
          );
          return;
        }

        const sessionId = setCachedCsv(req, csvContent);
        const rowCount = Math.max(
          detected.sampleRows.length,
          csvContent.split(/\r?\n/).filter((line) => line.trim()).length - detected.skipHeaderRows,
        );

        res.send(
          generateFirstRunMappingPage({
            detected,
            sessionId,
            accountName,
            accountType,
            rowCount,
          }),
        );
      } catch (err) {
        console.error("First-run upload error:", err);
        res.status(400).send(
          generateFirstRunUploadPage({
            error: {
              message: "We could not read that file.",
              details: userFacingDetails(err),
            },
          }),
        );
      }
    },
  );

  /** POST /first-run/import — import and land on the ratio */
  router.post("/import", async (req: Request, res: Response) => {
    let importedCount: number | undefined;
    try {
      const services = servicesOf(req);
      const sessionId = String(req.body.sessionId ?? "");
      const csvContent = getCachedCsv(req, sessionId);
      if (!csvContent) {
        res.status(400).send(
          generateFirstRunUploadPage({ error: { message: SESSION_EXPIRED } }),
        );
        return;
      }

      const columnCount = optionalIndex(req.body.columnCount) ?? 0;
      const roles = rolesFromBody(req, columnCount);
      const problems = mappingProblems(roles);
      if (problems.length > 0) {
        res.status(400).send(
          generateFirstRunUploadPage({
            error: { message: "That mapping cannot be read.", details: problems },
          }),
        );
        return;
      }

      const accountName = String(req.body.accountName ?? "").trim() || "Checking";
      const accountType = String(req.body.accountType ?? "") as AccountType;
      if (!Object.values(AccountType).includes(accountType)) {
        res.status(400).send(
          generateFirstRunUploadPage({ error: { message: "Choose an account type." } }),
        );
        return;
      }

      const skipHeaderRows = optionalIndex(req.body.skipHeaderRows) ?? 1;
      const dateFormat = String(req.body.dateFormat ?? "YYYY-MM-DD");
      const invertSign = req.body.invertSign === "on" || req.body.invertSign === "true";

      const mappingConfig = {
        date_column: roles.date as number,
        date_format: dateFormat,
        description_columns: roles.description,
        amount_column: roles.amount,
        debit_column: roles.debit,
        credit_column: roles.credit,
        type_indicator_column: roles.typeIndicator,
        invert_sign: invertSign,
        category_column: roles.category,
        balance_column: roles.balance,
        skip_header_rows: skipHeaderRows,
      };

      // Map with the existing engine, keeping the rows it would drop (a bad date or
      // amount is skipped silently everywhere else). First run refuses anything partial.
      const mapped = services.csvMappingService.applyMappingWithReport(
        csvContent,
        mappingConfig,
        accountName,
      );
      if (mapped.skipped.length > 0) {
        res.status(400).send(
          generateFirstRunUploadPage({
            error: {
              message: `Some rows in this file could not be read, so nothing was imported.`,
              details: [
                ...mapped.skipped
                  .slice(0, 5)
                  .map((row) => `Row ${row.row}: ${row.reason}.`),
                "Fix those rows or export the file again, then drop it back in.",
              ],
            },
          }),
        );
        return;
      }

      const standardizedCsv = mapped.csvContent;
      const previewResult = await services.transactionService.previewImport(standardizedCsv);
      const unreadable = describeUnreadableRows(previewResult);
      const readable = previewResult.transactions.filter(
        (transaction) => previewRowStatus(transaction) !== "invalid",
      ).length;

      if (readable === 0 || unreadable.length > 0) {
        const total = previewResult.validation.totalRows;
        res.status(400).send(
          generateFirstRunUploadPage({
            error: {
              message:
                readable === 0
                  ? `None of the ${total} row(s) in this file could be read, so nothing was imported.`
                  : "Some rows in this file could not be read, so nothing was imported.",
              details: [
                ...unreadable,
                "Fix those rows or export the file again, then drop it back in.",
              ],
            },
          }),
        );
        return;
      }

      // Only now is anything written: the file parsed cleanly, so the account exists for a reason.
      const existingAccount = (await services.accountService.getAllAccounts()).find(
        (account) => account.name.trim().toLowerCase() === accountName.toLowerCase(),
      );
      let accountId = existingAccount?.id;
      let createdAccountId: number | undefined;
      let createdMappingId: number | undefined;
      if (accountId === undefined) {
        const created = await services.accountService.createAccount(accountName, accountType);
        if (!created.success || created.accountId === undefined) {
          res.status(400).send(
            generateFirstRunUploadPage({
              error: { message: created.message, details: ["Pick a different account name."] },
            }),
          );
          return;
        }
        accountId = created.accountId;
        createdAccountId = accountId;
      }

      const savedMapping = await services.csvMappingService.getMappingForAccount(accountId);
      if (savedMapping) {
        await services.csvMappingService.updateMapping(savedMapping.id, mappingConfig);
      } else {
        createdMappingId = await services.csvMappingService.saveMapping({
          account_id: accountId,
          mapping_name: "Default",
          ...mappingConfig,
        });
      }

      const undoSetup = async () => {
        if (createdMappingId !== undefined) await services.csvMappingService.deleteMapping(createdMappingId);
        if (createdAccountId !== undefined) await services.accountService.deleteAccount(createdAccountId);
      };

      let result;
      try {
        result = await services.transactionService.importTransactions(standardizedCsv);
      } catch (importError) {
        await undoSetup();
        throw importError;
      }
      const duplicates = result.duplicatesFound ?? 0;
      if (!importReadFile(result)) {
        await undoSetup();
        res.status(400).send(
          generateFirstRunUploadPage({
            error: {
              message: "Nothing was imported.",
              details: [result.message],
            },
          }),
        );
        return;
      }

      importedCount = result.count ?? 0;
      deleteCachedCsv(req, sessionId);

      // Best-effort: the rows are committed, so a failed touch must not hide the ratio.
      await services.accountService
        .touchLastImportedAt(accountId, "upload")
        .catch((error) => console.warn("Last-imported update failed (non-fatal):", error));

      const months = monthsIn(previewResult);
      const ratio = await services.budgetRuleService.getRatioForMonths(months);
      if (!ratio) {
        res.status(400).send(
          generateFirstRunUploadPage({
            error: {
              message: "Those transactions imported, but we could not total them into a ratio.",
              details: ["Open the Check-in page from the menu — your rows are there."],
            },
          }),
        );
        return;
      }

      // The ratio's one next step is a Days page; onboarding gating must not bounce it back here.
      await services.userPreferenceService
        .setPreference("onboarding_completed", "true")
        .catch((error) => console.warn("Could not mark onboarding complete:", error));

      res.send(
        generateFirstRunRatioPage({
          ratio,
          planMonth: months[months.length - 1] ?? null,
          source: {
            kind: "csv",
            summary: {
              imported: result.count ?? 0,
              duplicates,
              skipped: result.invalidRecords ?? 0,
            },
          },
        }),
      );
    } catch (err) {
      console.error("First-run import error:", err);
      sendImportFailure(res, err, importedCount);
    }
  });

  return router;
}
