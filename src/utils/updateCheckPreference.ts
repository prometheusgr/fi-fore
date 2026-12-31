export const UPDATE_CHECK_PREFERENCE_KEY = "update_check_enabled";

// On until someone turns it off: patched releases still reach most installs.
export function parseUpdateCheckEnabled(value: string | null): boolean {
  return value !== "false";
}
