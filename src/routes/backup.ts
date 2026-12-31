import { Router, Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { databaseFor, servicesFor } from "../core/requestServices";
import { householdToday } from "../core/householdToday";
import { DatabaseManager } from "../database/DatabaseManager";
import { getCurrentDate } from "../utils/dateUtils";
import { getAppVersion } from "../utils/appVersion";
import { Features } from "../config/features";
import { ConflictError, ValidationError } from "../errors/AppError";
import { generateBackupView } from "../views/BackupView";
import {
  backupExtension,
  backupPassphraseFrom,
  parseSchemaVersionFromFilename,
  restorePassphraseFrom,
  withPrivateTempDir,
  withRestoreSource,
  writeBackup,
} from "../services/BackupFileService";

export { parseSchemaVersionFromFilename };

const router = Router();
const MAX_RESTORE_UPLOAD_BYTES = 100 * 1024 * 1024;
const restoreUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESTORE_UPLOAD_BYTES },
});
const NOT_A_BACKUP_MESSAGE = "This file isn't a fi-fore backup, or it is damaged.";

// Desktop requests carry no household; server ones do. Either signal refuses an unscoped server request (#161).
function isServerRequest(req: Request): boolean {
  return Boolean(req.householdId);
}

function refuseUnscopedServerRequest(req: Request, res: Response): boolean {
  if (Features.SERVER_MODE && !isServerRequest(req)) {
    res.status(404).json({ error: "Backup route requires household context." });
    return true;
  }
  return false;
}

export function generateBackupFilename(
  appVersion: string,
  schemaVersion: number,
  dateStr: string = getCurrentDate(),
  encrypted = false,
): string {
  return `fi-fore-backup-v${appVersion}-schema${schemaVersion}-${dateStr}${backupExtension(encrypted)}`;
}

export function validateBackupFile(sourcePath: string): number {
  DatabaseManager.validateBackupFile(sourcePath);
  return DatabaseManager.getLatestMigrationVersion();
}

async function currentSchemaVersion(req: Request): Promise<number> {
  const stats = await databaseFor(req).getStats();
  return stats.schemaVersion || DatabaseManager.getLatestMigrationVersion();
}

router.get("/backup", async (req: Request, res: Response) => {
  const requestDbManager = databaseFor(req);
  const [stats, exportYears, today] = await Promise.all([
    requestDbManager.getStats(),
    servicesFor(req).get("workbookExportService").yearOptions(),
    householdToday(req),
  ]);
  const appVersion = getAppVersion();
  const schemaVersion = stats.schemaVersion || DatabaseManager.getLatestMigrationVersion();
  res.send(
    generateBackupView({
      appVersion,
      schemaVersion,
      dbSizeMB: stats.dbSizeMB,
      dbPath: requestDbManager.getDatabasePath(),
      isServerMode: Boolean(req.householdId),
      suggestedFilename: generateBackupFilename(appVersion, schemaVersion, today),
      exportYears,
      exportYear: Number(today.slice(0, 4)),
    }),
  );
});

router.get("/backup/status", async (req: Request, res: Response) => {
  if (refuseUnscopedServerRequest(req, res)) return;
  try {
    const appVersion = getAppVersion();
    const dbManager = databaseFor(req);
    const stats = await dbManager.getStats();
    const maxVersion = DatabaseManager.getLatestMigrationVersion();

    const status = {
      appVersion,
      schemaVersion: stats.schemaVersion || maxVersion,
      dbSizeMB: stats.dbSizeMB,
      suggestedFilename: generateBackupFilename(
        appVersion,
        stats.schemaVersion || maxVersion,
        await householdToday(req),
      ),
    } as Record<string, unknown>;
    if (!isServerRequest(req)) status.dbPath = dbManager.getDatabasePath();
    res.json(status);
  } catch (err) {
    console.error("Backup status error:", err);
    res.status(500).json({ error: "Could not read the backup status." });
  }
});

async function downloadBackup(req: Request, res: Response, passphrase: string | null): Promise<void> {
  const appVersion = getAppVersion();
  const schemaVersion = await currentSchemaVersion(req);
  const filename = generateBackupFilename(appVersion, schemaVersion, await householdToday(req), Boolean(passphrase));
  await withPrivateTempDir(async (dir) => {
    const tempPath = path.join(dir, filename);
    await writeBackup(databaseFor(req), tempPath, { passphrase, appVersion, schemaVersion });
    await new Promise<void>((resolve, reject) => {
      res.download(tempPath, filename, (err) => (err ? reject(err) : resolve()));
    });
  });
}

router.get("/backup/download", async (req: Request, res: Response) => {
  if (refuseUnscopedServerRequest(req, res)) return;
  if (!isServerRequest(req)) {
    res.status(404).json({ error: "Backup download is available in server mode only." });
    return;
  }
  await downloadBackup(req, res, null);
});

async function saveDesktopBackup(req: Request, res: Response, passphrase: string | null): Promise<void> {
  const { destPath } = req.body as { destPath?: string };
  if (!destPath) throw new ValidationError("destPath is required");
  const destDir = path.dirname(destPath);
  if (!fs.existsSync(destDir)) throw new ValidationError(`Destination directory does not exist: ${destDir}`);
  const appVersion = getAppVersion();
  const schemaVersion = await currentSchemaVersion(req);
  await writeBackup(databaseFor(req), destPath, { passphrase, appVersion, schemaVersion });
  res.json({ success: true, filename: path.basename(destPath), destPath, encrypted: Boolean(passphrase) });
}

router.post("/backup", async (req: Request, res: Response) => {
  if (refuseUnscopedServerRequest(req, res)) return;
  const body = (req.body ?? {}) as { passphrase?: unknown; confirmPassphrase?: unknown };
  const passphrase = backupPassphraseFrom(body.passphrase, body.confirmPassphrase);
  if (isServerRequest(req)) await downloadBackup(req, res, passphrase);
  else await saveDesktopBackup(req, res, passphrase);
});

function validateRestoreFile(plainPath: string): void {
  try {
    DatabaseManager.validateBackupFile(plainPath);
  } catch {
    throw new ValidationError(NOT_A_BACKUP_MESSAGE);
  }
}

async function restoreFrom(req: Request, sourcePath: string, passphrase: string | null): Promise<void> {
  await withRestoreSource(sourcePath, passphrase, DatabaseManager.getLatestMigrationVersion(), async (plainPath) => {
    validateRestoreFile(plainPath);
    try {
      await databaseFor(req).restoreFromBackup(plainPath, { applyImmediately: isServerRequest(req) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("restore is already in progress")) throw new ConflictError(message);
      throw err;
    }
  });
}

function restoreResponse(req: Request, restoredFrom: string): Record<string, unknown> {
  return { success: true, restoredFrom, restartRequired: !isServerRequest(req) };
}

async function restoreUploadedFile(req: Request, res: Response, file: Express.Multer.File, passphrase: string | null): Promise<void> {
  await withPrivateTempDir(async (dir) => {
    const schemaHint = parseSchemaVersionFromFilename(file.originalname ?? "");
    const uploadPath = path.join(dir, schemaHint === null ? "upload" : `upload-schema${schemaHint}`);
    fs.writeFileSync(uploadPath, file.buffer, { mode: 0o600 });
    await restoreFrom(req, uploadPath, passphrase);
  });
  res.json(restoreResponse(req, path.basename(file.originalname || "backup")));
}

async function restoreDesktopFile(req: Request, res: Response, passphrase: string | null): Promise<void> {
  const { sourcePath } = req.body as { sourcePath?: string };
  if (!sourcePath) throw new ValidationError("sourcePath is required");
  if (!fs.existsSync(sourcePath)) throw new ValidationError(`Backup file not found: ${sourcePath}`);
  await restoreFrom(req, sourcePath, passphrase);
  res.json(restoreResponse(req, path.basename(sourcePath)));
}

router.post(
  "/restore",
  (req, res, next) => isServerRequest(req) ? restoreUpload.single("backup")(req, res, next) : next(),
  async (req: Request, res: Response) => {
    if (refuseUnscopedServerRequest(req, res)) return;
    const passphrase = restorePassphraseFrom((req.body ?? {}).passphrase);
    if (req.file) return restoreUploadedFile(req, res, req.file, passphrase);
    if (isServerRequest(req)) throw new ValidationError("Choose a backup file to upload.");
    return restoreDesktopFile(req, res, passphrase);
  },
);

export default router;
