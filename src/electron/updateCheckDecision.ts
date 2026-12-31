import { allowsAutoUpdate, type UserDataLocation } from "./userDataPath";
import { parseUpdateCheckEnabled, UPDATE_CHECK_PREFERENCE_KEY } from "../utils/updateCheckPreference";
import { ServiceContainer } from "../core/ServiceContainer";

export type UpdateCheckDecision = { start: true } | { start: false; reason: string };

export function shouldStartUpdateCheck(
  location: UserDataLocation,
  isPackaged: boolean,
  preferenceValue: string | null,
): UpdateCheckDecision {
  if (!allowsAutoUpdate(location, isPackaged)) {
    return { start: false, reason: location.isolated ? "isolated test launch" : "not packaged" };
  }
  if (!parseUpdateCheckEnabled(preferenceValue)) {
    return { start: false, reason: "switched off in Setup" };
  }
  return { start: true };
}

// The same store the switch writes to on desktop. A read that fails counts as off.
export async function readUpdateCheckPreference(): Promise<string | null> {
  try {
    return await ServiceContainer.getInstance().get("userPreferenceService").getPreference(UPDATE_CHECK_PREFERENCE_KEY);
  } catch (err) {
    console.error("Could not read the update check switch:", err);
    return "false";
  }
}
