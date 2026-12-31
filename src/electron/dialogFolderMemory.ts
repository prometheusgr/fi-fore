import * as path from "path";

export type DialogPurpose = "backup" | "import-folder";

const PURPOSES: readonly string[] = ["backup", "import-folder"];

export interface DialogResultLike {
  canceled?: boolean;
  filePath?: string;
  filePaths?: string[];
}

export function parseDialogPurpose(raw: unknown): DialogPurpose | null {
  return typeof raw === "string" && PURPOSES.includes(raw) ? (raw as DialogPurpose) : null;
}

export function folderPreferenceKey(purpose: DialogPurpose): string {
  return `last_dialog_folder_${purpose.replace("-", "_")}`;
}

// A stored folder that no longer exists falls back to what the caller asked for (the OS default).
export function resolveDefaultPath(input: {
  storedFolder: string | null;
  requested: string | undefined;
  folderExists: (dir: string) => boolean;
}): string | undefined {
  const { storedFolder, requested, folderExists } = input;
  if (!storedFolder || !folderExists(storedFolder)) return requested;
  if (!requested) return storedFolder;
  if (path.isAbsolute(requested)) return requested;
  return path.join(storedFolder, requested);
}

export function folderToRemember(result: DialogResultLike, chosenIsFolder = false): string | null {
  if (result.canceled) return null;
  const chosen = result.filePath ?? result.filePaths?.[0];
  if (!chosen) return null;
  return chosenIsFolder ? chosen : path.dirname(chosen);
}
