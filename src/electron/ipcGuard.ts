export interface IpcSenderEvent {
  senderFrame?: { url: string } | null;
}

type SenderCheck<E> = (event: E) => boolean;

const APP_HOSTNAMES = ["localhost", "127.0.0.1"];
const DIALOG_PROPERTIES = new Set(["openFile", "openDirectory", "createDirectory"]);

export interface DialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
  properties?: string[];
  purpose?: string;
}

// Bank pages run in webviews in the same app; only the app's own origin may drive the main process.
export function isAppSender(event: IpcSenderEvent, port: number): boolean {
  const url = event.senderFrame?.url;
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && APP_HOSTNAMES.includes(parsed.hostname) && parsed.port === String(port);
  } catch {
    return false;
  }
}

export function guardHandle<E, A extends unknown[], R>(
  isAllowed: SenderCheck<E>,
  handler: (event: E, ...args: A) => R,
): (event: E, ...args: A) => R {
  return (event, ...args) => {
    if (!isAllowed(event)) {
      console.warn("IPC refused from untrusted sender:", senderUrl(event));
      throw new Error("IPC refused: untrusted sender");
    }
    return handler(event, ...args);
  };
}

export function guardListener<E, A extends unknown[]>(
  isAllowed: SenderCheck<E>,
  listener: (event: E, ...args: A) => void,
): (event: E, ...args: A) => void {
  return (event, ...args) => {
    if (isAllowed(event)) listener(event, ...args);
    else console.warn("IPC message dropped from untrusted sender:", senderUrl(event));
  };
}

function senderUrl(event: unknown): string {
  return (event as IpcSenderEvent)?.senderFrame?.url ?? "(no frame)";
}

export function pickDialogOptions(raw: unknown): DialogOptions {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const picked: DialogOptions = {};
  if (typeof source.title === "string") picked.title = source.title;
  if (typeof source.defaultPath === "string") picked.defaultPath = source.defaultPath;
  if (typeof source.purpose === "string") picked.purpose = source.purpose;
  if (Array.isArray(source.filters)) picked.filters = source.filters.flatMap(toFilter);
  if (Array.isArray(source.properties)) {
    picked.properties = source.properties.filter(
      (p): p is string => typeof p === "string" && DIALOG_PROPERTIES.has(p),
    );
  }
  return picked;
}

function toFilter(raw: unknown): { name: string; extensions: string[] }[] {
  if (!raw || typeof raw !== "object") return [];
  const { name, extensions } = raw as Record<string, unknown>;
  if (typeof name !== "string" || !Array.isArray(extensions)) return [];
  const kept = extensions.filter((e): e is string => typeof e === "string");
  return kept.length > 0 ? [{ name, extensions: kept }] : [];
}
