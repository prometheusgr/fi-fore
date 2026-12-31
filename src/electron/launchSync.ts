// Desktop launch sync (#745); the sync window is the service's, so this always calls sync().

interface LaunchSyncService {
  isConnected(): Promise<boolean>;
  sync(): Promise<{ warnings?: string[] }>;
}

interface Logger {
  error(...args: unknown[]): void;
  warn?(...args: unknown[]): void;
}

// A failed sync is only logged and announced: the sidebar sync box reloads and shows it; the service's sync window spares a repeat request.
export function syncIfStale(
  service: LaunchSyncService,
  logger: Logger = console,
  onSettled: () => void = () => undefined,
): Promise<void> {
  return run(service, logger, onSettled);
}

/** The window shows at ready-to-show regardless: this never blocks it. */
async function run(service: LaunchSyncService, logger: Logger, onSettled: () => void): Promise<void> {
  try {
    if (!(await service.isConnected())) return;
    logWarnings(await service.sync(), logger);
  } catch (err) {
    // Name only: an unexpected error's message may quote the Access URL.
    logger.error("Launch sync failed:", err instanceof Error ? err.name : typeof err);
  }
  notifySettled(onSettled, logger);
}

// A count only: nobody sees this sync's summary, and SimpleFIN's text is third-party data.
function logWarnings(result: { warnings?: string[] }, logger: Logger): void {
  const count = result.warnings?.length ?? 0;
  if (count > 0) logger.warn?.(`Launch sync: SimpleFIN sent ${count} ${count === 1 ? "warning" : "warnings"}.`);
}

function notifySettled(onSettled: () => void, logger: Logger): void {
  try {
    onSettled();
  } catch (err) {
    logger.error("Launch sync notice failed:", err instanceof Error ? err.name : typeof err);
  }
}

interface ReadyWindow {
  isDestroyed(): boolean;
  show(): void;
  once(event: "ready-to-show", listener: () => void): unknown;
}

// Sync starts after show(), never awaited, once per window, so a slow bank never holds up the paint.
export function showWindowOnReady(win: ReadyWindow, startSync: () => void): void {
  let handled = false;
  win.once("ready-to-show", () => {
    if (handled || win.isDestroyed()) return;
    handled = true;
    win.show();
    try {
      startSync();
    } catch (err) {
      console.error("Launch sync could not start:", err instanceof Error ? err.name : typeof err);
    }
  });
}
