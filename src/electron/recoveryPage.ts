import type { StartupHealth } from "./recovery";
import { paletteToCss } from "../views/palette";

export function renderRecoveryHtml(health: StartupHealth): string {
  const details = {
    message: health.message || "Unknown database startup error",
    diagnostics: health.diagnostics,
  };
  const detailsJson = JSON.stringify(details, null, 2)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>fi-fore Recovery</title>
  <style>
${paletteToCss()}
    :root { --card-shadow: 0 1px 3px color-mix(in srgb, var(--text) 12%, transparent); }
    body { font-family: Segoe UI, sans-serif; margin: 0; background: var(--ground); color: var(--text); }
    .container { max-width: 860px; margin: 2rem auto; padding: 1.5rem; }
    .card { background: var(--surface); border: 1px solid transparent; box-shadow: var(--card-shadow); border-radius: 12px; padding: 1.25rem; margin-bottom: 1rem; }
    h1 { margin-top: 0; font-size: 1.5rem; }
    p { line-height: 1.45; }
    .warn { background: var(--attention-tint); border-color: var(--attention-border); }
    .actions { display: flex; flex-wrap: wrap; gap: 0.75rem; }
    button { border: none; border-radius: 8px; padding: 0.7rem 1rem; cursor: pointer; font-weight: 600; }
    .primary { background: var(--accent); color: var(--text-on-color); }
    .secondary { background: var(--surface-sunken); color: var(--text); }
    .danger { background: var(--danger); color: var(--text-on-color); }
    pre { background: var(--text); color: var(--surface-sunken); border-radius: 10px; padding: 0.85rem; overflow-x: auto; }
    #status { min-height: 1.5rem; color: var(--good); font-weight: 600; }
  </style>
</head>
<body>
  <div class="container">
    <div class="card warn">
      <h1>Database Recovery Needed</h1>
      <p>fi-fore could not open your database safely. This can happen after an interrupted shutdown or a corrupted WAL file.</p>
      <p>Recent uncommitted transactions may need to be rolled back to recover. Choose a recovery option below.</p>
    </div>

    <div class="card">
      <div class="actions">
        <button id="retry" class="primary">Retry Open</button>
        <button id="restoreLatest" class="secondary">Restore Latest Auto Backup</button>
        <button id="restoreFile" class="secondary">Restore From Backup File</button>
        <button id="archiveWal" class="danger">Archive WAL and Retry</button>
      </div>
      <p id="status"></p>
    </div>

    <div class="card">
      <h2 style="margin-top:0;font-size:1.05rem;">Diagnostics</h2>
      <pre id="diagnostics">${detailsJson}</pre>
    </div>
  </div>

  <script>
    const statusEl = document.getElementById('status');
    const diagnosticsEl = document.getElementById('diagnostics');

    function setStatus(message, isError = false) {
      statusEl.textContent = message;
      statusEl.style.color = isError ? 'var(--danger)' : 'var(--good)';
    }

    function setDiagnostics(payload) {
      diagnosticsEl.textContent = JSON.stringify(payload, null, 2);
    }

    async function runAction(action, pendingText) {
      setStatus(pendingText);
      try {
        const result = await action();
        if (!result || !result.success) {
          setStatus(result?.message || 'Recovery action failed', true);
          if (result?.diagnostics) setDiagnostics(result);
          return;
        }
        setStatus(result.message || 'Recovery succeeded. Opening fi-fore...');
        if (result.diagnostics) setDiagnostics(result);
        if (result.restartRequired && window.electronAPI?.restartApp) {
          setStatus('Restarting fi-fore to apply the restored backup...');
          await window.electronAPI.restartApp();
        }
      } catch (error) {
        setStatus(String(error), true);
      }
    }

    document.getElementById('retry').addEventListener('click', () =>
      runAction(() => window.electronAPI.dbRecoveryRetry(), 'Retrying database open...')
    );

    document.getElementById('restoreLatest').addEventListener('click', () =>
      runAction(() => window.electronAPI.dbRecoveryRestoreLatest(), 'Restoring latest auto backup...')
    );

    document.getElementById('restoreFile').addEventListener('click', () =>
      runAction(() => window.electronAPI.dbRecoveryRestoreFromDialog(), 'Opening file picker...')
    );

    document.getElementById('archiveWal').addEventListener('click', async () => {
      const confirmed = window.confirm('Archive current WAL and retry? Recent uncommitted writes may be rolled back.');
      if (!confirmed) return;
      await runAction(() => window.electronAPI.dbRecoveryArchiveWalAndRetry(), 'Archiving WAL and retrying...');
    });
  </script>
</body>
</html>`;
}
