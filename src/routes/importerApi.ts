import { Router, Request, Response } from "express";
import type {
  MappingConfiguration,
  ImportPreview,
  ImportCommitResult,
} from "../importer";
import { servicesFor } from "../core/requestServices";
import { CsvColumnMapping } from "../models/CsvColumnMapping";
import { ValidationError, NotFoundError } from "../errors/AppError";
import { success, error } from "../utils/apiResponse";
import { getImportFreshness } from "../utils/importFreshness";
import { parseDbTimestamp } from "../utils/dateUtils";
import { parseIdParam } from "../utils/validation";
import { importReadFile } from "../services/CsvImportService";

const router = Router();
const IMPORTER_API_TOKEN = process.env.IMPORTER_API_TOKEN;

function isLocalAddress(address: string | undefined): boolean {
  if (!address) {
    return false;
  }

  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}

function getBearerToken(
  authorizationHeader: string | undefined,
): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

router.use((req: Request, res: Response, next) => {
  const remoteAddress = req.socket.remoteAddress;
  if (!isLocalAddress(remoteAddress)) {
    error(
      res,
      new ValidationError("Importer API is available only on localhost"),
    );
    return;
  }

  if (IMPORTER_API_TOKEN) {
    const token = getBearerToken(req.header("authorization"));
    if (token !== IMPORTER_API_TOKEN) {
      error(res, new ValidationError("Unauthorized importer API token"));
      return;
    }
  }

  next();
});

router.get("/health", async (_req: Request, res: Response) => {
  success(res, {
    ok: true,
    service: "fi-fore-importer-host-api",
  });
});

function toMappingConfiguration(
  mapping: CsvColumnMapping,
): MappingConfiguration {
  return {
    dateFormat: mapping.date_format,
    dateColumn: mapping.date_column,
    descriptionColumns: mapping.description_columns,
    amountColumn: mapping.amount_column,
    debitColumn: mapping.debit_column,
    creditColumn: mapping.credit_column,
    typeIndicatorColumn: mapping.type_indicator_column,
    categoryColumn: mapping.category_column,
    balanceColumn: mapping.balance_column,
    invertSign: mapping.invert_sign,
    skipHeaderRows: mapping.skip_header_rows,
  };
}

function toStoredMapping(
  accountId: number,
  mappingName: string,
  mapping: MappingConfiguration,
): Omit<CsvColumnMapping, "id" | "created_at" | "updated_at"> {
  return {
    account_id: accountId,
    mapping_name: mappingName,
    date_column: mapping.dateColumn,
    date_format: mapping.dateFormat,
    description_columns: mapping.descriptionColumns,
    amount_column: mapping.amountColumn,
    debit_column: mapping.debitColumn,
    credit_column: mapping.creditColumn,
    type_indicator_column: mapping.typeIndicatorColumn,
    invert_sign: mapping.invertSign,
    category_column: mapping.categoryColumn,
    balance_column: mapping.balanceColumn,
    skip_header_rows: mapping.skipHeaderRows,
  };
}

function getStandardizedCsv(body: Record<string, unknown>): string {
  const standardizedCsv =
    typeof body.standardizedCsv === "string"
      ? body.standardizedCsv
      : typeof body.csvContent === "string"
        ? body.csvContent
        : "";

  if (!standardizedCsv.trim()) {
    throw new ValidationError("standardizedCsv is required");
  }

  return standardizedCsv;
}

router.get("/accounts", async (req: Request, res: Response) => {
  const accountService = servicesFor(req).get("accountService");
  const accounts = await accountService.getAllAccounts();

  success(
    res,
    accounts.map((account) => ({ id: account.id, name: account.name })),
  );
});

// Zone-less DB timestamps read as local time in a client's new Date(); ISO with Z doesn't.
function toIsoTimestamp(value: string | null): string | null {
  // eslint-disable-next-line no-restricted-syntax -- machine-readable instant, not display
  return value ? (parseDbTimestamp(value)?.toISOString() ?? null) : null;
}

router.get("/accounts/import-status", async (req: Request, res: Response) => {
  const accountService = servicesFor(req).get("accountService");
  const statuses = (await accountService.getAccountImportStatuses()).filter((status) => !status.closed_on);

  success(
    res,
    statuses.map((status) => {
      const freshness = getImportFreshness(status.last_imported_date);

      return {
        accountId: status.account_id,
        accountName: status.account_name,
        accountType: status.account_type,
        lastImportedAt: toIsoTimestamp(status.last_imported_date),
        freshnessLabel: freshness.label,
        freshnessClass: freshness.cssClass,
      };
    }),
  );
});

router.get("/accounts/:id", async (req: Request, res: Response) => {
  const accountService = servicesFor(req).get("accountService");
  const accountId = parseIdParam(req.params.id, "account ID");
  const account = await accountService.getAccountById(accountId);

  if (!account) {
    throw new NotFoundError("Account", accountId);
  }

  success(res, { id: account.id, name: account.name });
});

router.get("/mappings", async (req: Request, res: Response) => {
  const mappingService = servicesFor(req).get("csvMappingService");
  const accountService = servicesFor(req).get("accountService");

  const [mappings, accounts] = await Promise.all([
    mappingService.getAllMappings(),
    accountService.getAllAccounts(),
  ]);

  const accountNames = new Map(
    accounts.map((account) => [account.id, account.name]),
  );

  success(
    res,
    mappings.map((mapping) => ({
      id: mapping.id,
      accountId: mapping.account_id,
      accountName:
        mapping.account_id == null
          ? "Multiple accounts"
          : accountNames.get(mapping.account_id) || "Unknown",
      mappingName: mapping.mapping_name,
    })),
  );
});

router.get("/mappings/:accountId", async (req: Request, res: Response) => {
  const mappingService = servicesFor(req).get("csvMappingService");
  const accountService = servicesFor(req).get("accountService");

  const accountId = parseIdParam(req.params.accountId, "account ID");
  const account = await accountService.getAccountById(accountId);
  if (!account) {
    throw new NotFoundError("Account", accountId);
  }

  const mapping = await mappingService.getMappingForAccount(accountId);
  if (!mapping) {
    success(res, null);
    return;
  }

  success(res, {
    id: mapping.id,
    accountId: mapping.account_id,
    accountName: account.name,
    mappingName: mapping.mapping_name,
    mapping: toMappingConfiguration(mapping),
  });
});

router.post("/mappings", async (req: Request, res: Response) => {
  const mappingService = servicesFor(req).get("csvMappingService");
  const accountService = servicesFor(req).get("accountService");

  const accountId = Number.parseInt(String(req.body.accountId), 10);
  const mappingName = String(req.body.mappingName || "").trim();
  const mapping = req.body.mapping as MappingConfiguration | undefined;

  if (!Number.isInteger(accountId) || accountId < 1) {
    throw new ValidationError("accountId is required");
  }
  if (!mappingName) {
    throw new ValidationError("mappingName is required");
  }
  if (!mapping) {
    throw new ValidationError("mapping is required");
  }

  const account = await accountService.getAccountById(accountId);
  if (!account) {
    throw new NotFoundError("Account", accountId);
  }

  const toPersist = toStoredMapping(accountId, mappingName, mapping);

  const mappingId = await mappingService.saveMapping(toPersist);

  const saved = await mappingService.getMappingById(mappingId);
  if (!saved) {
    throw new Error("Failed to load saved mapping");
  }

  success(
    res,
    {
      id: saved.id,
      accountId: saved.account_id,
      accountName: account.name,
      mappingName: saved.mapping_name,
      mapping: toMappingConfiguration(saved),
    },
    201,
  );
});

router.post("/touch-imported", async (req: Request, res: Response) => {
  const accountService = servicesFor(req).get("accountService");
  const accountId = Number.parseInt(String(req.body.accountId), 10);

  if (!Number.isInteger(accountId) || accountId < 1) {
    throw new ValidationError("accountId is required");
  }

  const account = await accountService.getAccountById(accountId);
  if (!account) {
    throw new NotFoundError("Account", accountId);
  }

  await accountService.touchLastImportedAt(accountId);
  res.status(204).send();
});

router.delete("/mappings/:id", async (req: Request, res: Response) => {
  const mappingService = servicesFor(req).get("csvMappingService");
  const mappingId = parseIdParam(req.params.id, "mapping ID");

  await mappingService.deleteMapping(mappingId);
  res.status(204).send();
});

router.post("/preview", async (req: Request, res: Response) => {
  const transactionService =
    servicesFor(req).get("transactionService");
  const accountService = servicesFor(req).get("accountService");
  const accountId = Number.parseInt(String(req.body.accountId), 10);

  if (!Number.isInteger(accountId) || accountId < 1) {
    throw new ValidationError("accountId is required");
  }

  const account = await accountService.getAccountById(accountId);
  if (!account) {
    throw new NotFoundError("Account", accountId);
  }

  const standardizedCsv = getStandardizedCsv(
    req.body as Record<string, unknown>,
  );

  const preview = await transactionService.previewImport(standardizedCsv);
  const invalidRows =
    preview.validation.missingRequiredFields +
    preview.validation.invalidDates +
    preview.validation.invalidAmounts;

  const response: ImportPreview = {
    totalRows: preview.validation.totalRows,
    validRows: preview.validation.validRows,
    invalidRows,
    duplicateRows: preview.validation.duplicates,
    sample: preview.transactions.slice(0, 10).map((row) => ({
      date: row.date,
      description: row.description,
      amount: row.amount,
      category: row.category,
    })),
  };

  success(res, response);
});

router.post("/import", async (req: Request, res: Response) => {
  const transactionService =
    servicesFor(req).get("transactionService");
  const accountService = servicesFor(req).get("accountService");

  const accountId = Number.parseInt(String(req.body.accountId), 10);
  if (!Number.isInteger(accountId) || accountId < 1) {
    throw new ValidationError("accountId is required");
  }

  const account = await accountService.getAccountById(accountId);
  if (!account) {
    throw new NotFoundError("Account", accountId);
  }

  const standardizedCsv = getStandardizedCsv(
    req.body as Record<string, unknown>,
  );
  const result = await transactionService.importTransactions(standardizedCsv);
  const isDuplicateOnly =
    !result.success &&
    (result.duplicatesFound ?? 0) > 0 &&
    (result.invalidRecords ?? 0) === 0;
  const isNoOp =
    !result.success &&
    (result.count ?? 0) === 0 &&
    (result.invalidRecords ?? 0) === 0;
  const shouldSucceed = result.success || isDuplicateOnly || isNoOp;

  if (importReadFile(result)) {
    await accountService.touchLastImportedAt(accountId, "upload");
  }

  const response: ImportCommitResult = {
    success: shouldSucceed,
    message: result.message,
    importedCount: result.count || 0,
    duplicateCount: result.duplicatesFound || 0,
    invalidCount: result.invalidRecords || 0,
  };

  success(res, response, shouldSucceed ? 200 : 400);
});

export default router;
