/** BackupController - Backup & Restore: optional passphrase on backup, asked for on restore when the file is encrypted (#1373) */
(function () {
  if (window.BackupController) return;

  const PASSPHRASE_REQUIRED = "BACKUP_PASSPHRASE_REQUIRED";
  const RESTART_DELAY_MS = 300;
  const RELOAD_DELAY_MS = 1500;
  const MIN_PASSPHRASE_LENGTH = 8;
  const SAVE_LABEL = "Save Backup…";
  const DOWNLOAD_LABEL = "Download Backup";

  const BackupController = {
    pendingSourcePath: null,

    init() {
      const root = document.querySelector('[data-controller="backup"]');
      if (!root || root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      this.pendingSourcePath = null;
      root.addEventListener("submit", (event) => this.handleSubmit(root, event));
      root.addEventListener("click", (event) => {
        const action = event.target.closest('[data-action="choose-restore"]');
        if (action) this.chooseRestore(root, action);
      });
    },

    isServerMode(root) {
      return root.dataset.serverMode === "true";
    },

    handleSubmit(root, event) {
      const form = event.target;
      if (form.matches('[data-testid="backup-form"]')) {
        event.preventDefault();
        this.backup(root, form);
      } else if (form.matches('[data-testid="restore-form"]')) {
        event.preventDefault();
        if (this.isServerMode(root)) this.uploadRestore(root, form);
        else this.restorePending(root, form);
      }
    },

    showStatus(root, message, type) {
      const banner = root.querySelector('[data-testid="backup-status"]');
      banner.textContent = message;
      banner.className = "alert alert-" + type;
      banner.hidden = false;
    },

    clearStatus(root) {
      const banner = root.querySelector('[data-testid="backup-status"]');
      banner.className = "alert";
      banner.hidden = true;
      banner.textContent = "";
    },

    field(root, testId) {
      return root.querySelector('[data-testid="' + testId + '"]');
    },

    // Mirrors the server's check so a mismatch never opens a save dialog; the server checks again.
    passphraseProblem(passphrase, confirmation) {
      if (!passphrase && !confirmation) return null;
      if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
        return "Use a passphrase of at least " + MIN_PASSPHRASE_LENGTH + " characters, or leave it blank for a plain backup.";
      }
      if (passphrase !== confirmation) return "The passphrases don't match.";
      return null;
    },

    clearBackupPassphrase(root) {
      for (const id of ["backup-passphrase", "backup-passphrase-confirm"]) {
        const input = this.field(root, id);
        input.value = "";
        input.removeAttribute("aria-invalid");
      }
    },

    async backup(root, form) {
      this.clearStatus(root);
      const passphraseInput = this.field(root, "backup-passphrase");
      const confirmInput = this.field(root, "backup-passphrase-confirm");
      const passphrase = passphraseInput.value;
      const problem = this.passphraseProblem(passphrase, confirmInput.value);
      confirmInput.removeAttribute("aria-invalid");
      if (problem) {
        const invalid = passphrase.length < MIN_PASSPHRASE_LENGTH ? passphraseInput : confirmInput;
        invalid.setAttribute("aria-invalid", "true");
        this.showStatus(root, problem, "error");
        invalid.focus();
        return;
      }
      const body = { passphrase, confirmPassphrase: confirmInput.value };
      if (this.isServerMode(root)) await this.downloadBackup(root, form, body);
      else await this.saveBackup(root, form, body);
    },

    async withBusyButton(button, busyLabel, idleLabel, work) {
      button.disabled = true;
      button.textContent = busyLabel;
      try {
        await work();
      } finally {
        button.disabled = false;
        button.textContent = idleLabel;
      }
    },

    async saveBackup(root, form, body) {
      const api = window.electronAPI;
      if (!api || !api.showSaveDialog) {
        this.showStatus(root, "File dialog not available (running outside Electron?)", "error");
        return;
      }
      const encrypted = Boolean(body.passphrase);
      const suggested = root.dataset.suggestedFilename;
      const result = await api.showSaveDialog({
        title: encrypted ? "Save Encrypted Backup" : "Save Database Backup",
        defaultPath: encrypted ? suggested + ".enc" : suggested,
        filters: encrypted
          ? [{ name: "Encrypted fi-fore Backup", extensions: ["enc"] }]
          : [{ name: "SQLite Backup", extensions: ["sqlite"] }],
        properties: ["createDirectory"],
        purpose: "backup",
      });
      if (result.canceled || !result.filePath) return;

      const button = form.querySelector('[data-testid="backup-submit"]');
      await this.withBusyButton(button, "Saving…", SAVE_LABEL, async () => {
        try {
          const data = await window.fetchJson("/api/backup", {
            method: "POST",
            body: JSON.stringify({ destPath: result.filePath, ...body }),
          });
          this.clearBackupPassphrase(root);
          this.showStatus(root, (data.encrypted ? "Encrypted backup saved: " : "Backup saved: ") + data.filename, "success");
        } catch (err) {
          this.showStatus(root, "Backup failed: " + err.message, "error");
        }
      });
    },

    filenameFrom(response, fallback) {
      const disposition = response.headers.get("content-disposition") || "";
      const match = disposition.match(/filename="?([^";]+)"?/);
      return match ? match[1] : fallback;
    },

    async errorMessageFrom(response) {
      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) return "server returned " + response.status;
      const data = await response.json();
      return (data.error && data.error.message) || data.error || "server returned " + response.status;
    },

    saveBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    },

    async downloadBackup(root, form, body) {
      const button = form.querySelector('[data-testid="backup-submit"]');
      await this.withBusyButton(button, "Preparing…", DOWNLOAD_LABEL, async () => {
        try {
          const response = await fetch("/api/backup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!response.ok) throw new Error(await this.errorMessageFrom(response));
          const filename = this.filenameFrom(response, root.dataset.suggestedFilename);
          this.saveBlob(await response.blob(), filename);
          this.clearBackupPassphrase(root);
          this.showStatus(root, "Backup downloaded: " + filename, "success");
        } catch (err) {
          this.showStatus(root, "Backup failed: " + err.message, "error");
        }
      });
    },

    askForPassphrase(root) {
      const section = this.field(root, "restore-passphrase-section");
      section.hidden = false;
      const submit = root.querySelector('[data-testid="restore-form"] [data-testid="restore-submit"]');
      submit.hidden = false;
      this.showStatus(root, "This backup is encrypted. Enter its passphrase, then restore it.", "info");
      this.field(root, "restore-passphrase").focus();
    },

    resetRestorePassphrase(root) {
      this.pendingSourcePath = null;
      this.field(root, "restore-passphrase").value = "";
      this.field(root, "restore-passphrase-section").hidden = true;
      if (!this.isServerMode(root)) {
        root.querySelector('[data-testid="restore-form"] [data-testid="restore-submit"]').hidden = true;
      }
    },

    afterRestore(root, data) {
      this.resetRestorePassphrase(root);
      const api = window.electronAPI;
      if (data.restartRequired && api && api.restartApp) {
        this.showStatus(root, "Restore staged from: " + data.restoredFrom + ". fi-fore will restart to apply it.", "success");
        setTimeout(() => api.restartApp(), RESTART_DELAY_MS);
      } else if (data.restartRequired) {
        this.showStatus(root, "Restore staged from: " + data.restoredFrom + ". Restart fi-fore to apply it.", "success");
      } else {
        this.showStatus(root, "Restore complete from: " + data.restoredFrom + ". The page will reload.", "success");
        setTimeout(() => window.location.reload(), RELOAD_DELAY_MS);
      }
    },

    restoreFailed(root, err) {
      if (err.code === PASSPHRASE_REQUIRED) {
        this.askForPassphrase(root);
        return;
      }
      this.showStatus(root, "Restore failed: " + err.message, "error");
      const input = this.field(root, "restore-passphrase");
      if (!this.field(root, "restore-passphrase-section").hidden) input.select();
    },

    async chooseRestore(root, button) {
      this.clearStatus(root);
      const api = window.electronAPI;
      if (!api || !api.showOpenDialog) {
        this.showStatus(root, "File dialog not available (running outside Electron?)", "error");
        return;
      }
      const result = await api.showOpenDialog({
        title: "Choose Backup File to Restore",
        filters: [{ name: "fi-fore Backup", extensions: ["sqlite", "enc"] }],
        properties: ["openFile"],
        purpose: "backup",
      });
      if (result.canceled || !result.filePaths || !result.filePaths[0]) return;

      const sourcePath = result.filePaths[0];
      const confirmed = window.confirm(
        "WARNING: This will replace ALL current data with the selected backup.\n\n" +
          "File: " + sourcePath + "\n\nThis cannot be undone. Continue?",
      );
      if (!confirmed) return;

      this.resetRestorePassphrase(root);
      this.pendingSourcePath = sourcePath;
      await this.withBusyButton(button, "Restoring…", "Choose Backup to Restore…", () =>
        this.sendDesktopRestore(root, { sourcePath }),
      );
    },

    async restorePending(root, form) {
      if (!this.pendingSourcePath) return;
      this.clearStatus(root);
      const passphrase = this.field(root, "restore-passphrase").value;
      const button = form.querySelector('[data-testid="restore-submit"]');
      await this.withBusyButton(button, "Restoring…", "Restore Encrypted Backup", () =>
        this.sendDesktopRestore(root, { sourcePath: this.pendingSourcePath, passphrase }),
      );
    },

    async sendDesktopRestore(root, body) {
      try {
        const data = await window.fetchJson("/api/restore", { method: "POST", body: JSON.stringify(body) });
        this.afterRestore(root, data);
      } catch (err) {
        this.restoreFailed(root, err);
      }
    },

    async uploadRestore(root, form) {
      this.clearStatus(root);
      const file = form.querySelector('input[type="file"]');
      if (!file.files || file.files.length === 0) {
        this.showStatus(root, "Choose a backup file to upload.", "error");
        file.focus();
        return;
      }
      const button = form.querySelector('[data-testid="restore-submit"]');
      await this.withBusyButton(button, "Restoring…", "Upload Backup to Restore", async () => {
        try {
          const data = await window.fetchJson("/api/restore", { method: "POST", body: new FormData(form) });
          this.afterRestore(root, data);
        } catch (err) {
          this.restoreFailed(root, err);
        }
      });
    },
  };

  window.BackupController = BackupController;
  document.addEventListener("DOMContentLoaded", () => BackupController.init());
  document.addEventListener("htmx:afterSwap", () => BackupController.init());
  BackupController.init();
})();
