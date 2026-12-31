import { wrapWithNavigation, escapeHtml } from "./BaseView";
import { renderPurposeLine } from "./components/PurposeLine";

export interface BackupStatusData {
  appVersion: string;
  schemaVersion: number;
  dbSizeMB: number;
  dbPath: string;
  suggestedFilename: string;
  isServerMode?: boolean;
  exportYears: number[];
  exportYear: number;
}

const LOST_PASSPHRASE_WARNING =
  "If you forget the passphrase, nobody can open this backup: not you, and not fi-fore. " +
  "We never keep a copy, so we can't reset it or recover it.";

/** Generate the Backup & Restore page */
export function generateBackupView(data: BackupStatusData): string {
  const isServerMode = Boolean(data.isServerMode);
  const content = `
    ${getBackupStyles()}

    <div class="backup-container" data-controller="backup" data-server-mode="${isServerMode}" data-suggested-filename="${escapeHtml(data.suggestedFilename)}">
      ${renderPurposeLine("backup")}

      ${renderDatabaseCard(data, isServerMode)}

      <div id="status-banner" class="alert" role="status" aria-live="polite" data-testid="backup-status" hidden></div>

      ${renderBackupCard(data, isServerMode)}
      ${renderExportCard(data, isServerMode)}
      ${renderRestoreCard(isServerMode)}
    </div>

    ${isServerMode
      ? `<div class="info-card server-only-notice">
          <h2>Bank CSV import</h2>
          <p>The embedded bank browser is available in the desktop app only. Server users can upload CSV files directly.</p>
        </div>`
      : ""}

    <script src="/backup-controller.js"></script>
  `;

  return wrapWithNavigation("Backup & Restore", content, "backup");
}

function renderDatabaseCard(data: BackupStatusData, isServerMode: boolean): string {
  return `
      <div class="info-card">
        <h2>Current Database</h2>
        <table class="info-table">
          <tr><th>App version</th><td>${escapeHtml(data.appVersion)}</td></tr>
          <tr><th>Schema version</th><td>${data.schemaVersion}</td></tr>
          <tr><th>File size</th><td>${data.dbSizeMB} MB</td></tr>
          ${isServerMode ? "" : `<tr><th>Location</th><td class="path">${escapeHtml(data.dbPath)}</td></tr>`}
        </table>
      </div>`;
}

function renderPassphraseFields(isServerMode: boolean): string {
  const serverNote = isServerMode
    ? `<p class="form-help">The server encrypts the file, so it handles the passphrase while it works. It never stores or logs it.</p>`
    : "";
  return `
        <fieldset class="passphrase-fieldset">
          <legend>Passphrase (optional)</legend>
          <p class="form-help" id="backup-passphrase-hint">Leave it blank for a plain backup, as before. With a passphrase, the backup can't be read without it.</p>
          <div class="form-group">
            <label class="form-label" for="backup-passphrase">Passphrase</label>
            <input class="form-input" id="backup-passphrase" name="passphrase" type="password" autocomplete="new-password"
              minlength="8" maxlength="1024" aria-describedby="backup-passphrase-hint backup-passphrase-warning" data-testid="backup-passphrase">
          </div>
          <div class="form-group">
            <label class="form-label" for="backup-passphrase-confirm">Confirm passphrase</label>
            <input class="form-input" id="backup-passphrase-confirm" name="confirmPassphrase" type="password" autocomplete="new-password"
              maxlength="1024" data-testid="backup-passphrase-confirm">
          </div>
          <p class="alert alert-warning" id="backup-passphrase-warning" data-testid="backup-passphrase-warning">${LOST_PASSPHRASE_WARNING}</p>
          ${serverNote}
        </fieldset>`;
}

function renderBackupCard(data: BackupStatusData, isServerMode: boolean): string {
  const button = isServerMode
    ? `<button type="submit" id="backup-btn" class="btn btn-primary" data-testid="backup-submit">Download Backup</button>`
    : `<button type="submit" id="backup-btn" class="btn btn-primary" data-testid="backup-submit">Save Backup&hellip;</button>`;
  return `
      <div class="action-card">
        <h2>Backup</h2>
        <p>fi-fore creates an automatic recovery backup when the app closes cleanly. Save a manual backup here whenever you want an explicit named copy. Automatic backups are never encrypted.</p>
        <p>The suggested filename includes the app and schema version so you can identify it later.</p>
        <p class="suggested-name">Suggested filename: <code>${escapeHtml(data.suggestedFilename)}</code></p>
        <form class="backup-form" method="post" action="/api/backup" data-testid="backup-form" novalidate>
          ${renderPassphraseFields(isServerMode)}
          ${button}
        </form>
      </div>`;
}

function renderExportCard(data: BackupStatusData, isServerMode: boolean): string {
  const where = isServerMode ? "on your fi-fore server" : "on this computer";
  const options = [...data.exportYears]
    .sort((a, b) => b - a)
    .map((year) => `<option value="${year}"${year === data.exportYear ? " selected" : ""}>${year}</option>`)
    .join("");
  return `
      <div class="action-card" data-testid="export-card">
        <h2>Export</h2>
        <p>One Excel workbook, made ${where}: your plan, the year's months (plan against actual per category, with the month totals), every transaction, and the readings. Money and dates are real numbers and dates, so your own formulas and pivots work on it.</p>
        <p class="form-help">Accounts are named by type and order (Cash account 1), never by their name, so the file carries no bank names or account numbers.</p>
        <form class="export-form" method="get" action="/api/export/workbook" data-testid="export-form">
          <div class="form-group">
            <label class="form-label" for="export-year">Year for months and readings</label>
            <select class="form-input export-year" id="export-year" name="year" data-testid="export-year">${options}</select>
          </div>
          <button type="submit" class="btn btn-secondary" data-testid="export-submit">Download as Excel</button>
        </form>
      </div>`;
}

function renderRestorePassphrase(): string {
  return `
          <div class="restore-passphrase" data-testid="restore-passphrase-section" hidden>
            <p class="form-help" id="restore-passphrase-hint">This backup is encrypted. Enter the passphrase it was saved with.</p>
            <div class="form-group">
              <label class="form-label" for="restore-passphrase">Backup passphrase</label>
              <input class="form-input" id="restore-passphrase" name="passphrase" type="password" autocomplete="current-password"
                maxlength="1024" aria-describedby="restore-passphrase-hint" data-testid="restore-passphrase">
            </div>
          </div>`;
}

function renderRestoreCard(isServerMode: boolean): string {
  const form = isServerMode
    ? `<form action="/api/restore" method="post" enctype="multipart/form-data" class="server-restore-form" data-testid="restore-form">
          <div class="form-group">
            <label class="form-label" for="backup-file">Backup file</label>
            <input id="backup-file" name="backup" type="file" accept=".sqlite,.enc" required>
          </div>
          ${renderRestorePassphrase()}
          <button type="submit" class="btn btn-danger" data-testid="restore-submit">Upload Backup to Restore</button>
        </form>`
    : `<form class="desktop-restore-form" data-testid="restore-form" novalidate>
          ${renderRestorePassphrase()}
          <button type="button" id="restore-btn" class="btn btn-danger" data-action="choose-restore">Choose Backup to Restore&hellip;</button>
          <button type="submit" class="btn btn-danger" data-testid="restore-submit" hidden>Restore Encrypted Backup</button>
        </form>`;
  return `
      <div class="action-card">
        <h2>Restore</h2>
        <p>Replace the current database with a previously saved backup file. <strong>All current data will be replaced.</strong></p>
        <p>If the backup was created with an older version of fi-fore, the app will automatically apply any missing migrations after restore. An encrypted backup asks for its passphrase.</p>
        ${form}
      </div>`;
}

function getBackupStyles(): string {
  return `
    <style>
      .backup-container {
        max-width: 700px;
      }
      .info-card, .action-card {
        background: var(--surface);
        border: 1px solid transparent;
        border-radius: 6px;
        padding: 20px 24px;
        margin-bottom: 20px;
        box-shadow: var(--card-shadow);
      }
      .info-card h2, .action-card h2 {
        margin: 0 0 12px;
        font-size: 1.1em;
        color: var(--text);
      }
      .info-table {
        border-collapse: collapse;
        width: 100%;
        font-size: 14px;
      }
      .info-table th {
        text-align: left;
        padding: 4px 12px 4px 0;
        color: var(--text-muted);
        font-weight: 500;
        white-space: nowrap;
        width: 140px;
      }
      .info-table td {
        padding: 4px 0;
        color: var(--text);
      }
      .info-table td.path {
        font-family: monospace;
        font-size: 12px;
        word-break: break-all;
        color: var(--text);
      }
      .suggested-name {
        font-size: 13px;
        color: var(--text);
        margin-bottom: 12px;
      }
      .suggested-name code {
        background: var(--page-bg);
        padding: 2px 6px;
        border-radius: 3px;
        font-size: 12px;
      }
      .passphrase-fieldset {
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: var(--space-3) var(--space-4);
        margin: 0 0 var(--space-4);
      }
      .passphrase-fieldset legend {
        font-weight: 500;
        color: var(--text);
        padding: 0 var(--space-1);
      }
      .passphrase-fieldset .form-input,
      .restore-passphrase .form-input {
        max-width: 360px;
      }
      .restore-passphrase {
        margin-bottom: var(--space-3);
      }
      .export-year {
        max-width: 160px;
      }
    </style>
  `;
}
