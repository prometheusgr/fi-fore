import type { UpdateAction } from "../../models/AccountUpdate";
import { updateActionLabel } from "../../utils/accountUpdate";
import { importHubUrl, importOptionUrl } from "../ImportHubView";

const LIVE_CONNECTIONS_URL = "/api/live-connections";

export interface UpdateActionLink {
  url: string;
  label: string;
  // The desktop app opens this page in the Import window; Reconnect has none and stays in the main window.
  importWindowUrl?: string;
  // Hours until the request guard opens (#2441); above 0 the action is held back.
  waitHours: number;
}

function actionUrl(action: UpdateAction, accountId: number, standalone: boolean): string {
  if (action === "reconnect") return LIVE_CONNECTIONS_URL;
  if (action === "sync") return importHubUrl(standalone);
  if (action === "bank-site") return `${importOptionUrl("download", standalone)}&account=${accountId}`;
  return `${importOptionUrl("csv", standalone)}&select=${accountId}`;
}

/** Where an account's update action leads and what its button says; Home's Needs you and the sidebar card share it. Sync waits out `hoursUntilNextSync`. */
export function updateActionLink(action: UpdateAction, accountId: number, hoursUntilNextSync = 0): UpdateActionLink {
  const waitHours = action === "sync" && hoursUntilNextSync > 0 ? hoursUntilNextSync : 0;
  const label = waitHours > 0 ? `SimpleFIN sync in ${waitHours}h` : updateActionLabel(action);
  const importWindowUrl = action === "reconnect" ? undefined : actionUrl(action, accountId, true);
  return { url: actionUrl(action, accountId, false), label, importWindowUrl, waitHours };
}
