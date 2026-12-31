// Home Assistant add-on entry point (#125): Supervisor options → env, drop root, boot server-production.

import {
  ADDON_DATA_DIR,
  dropRootPrivileges,
  resolveAddonEnvironment,
} from "./config/homeAssistantAddon";

Object.assign(process.env, resolveAddonEnvironment(ADDON_DATA_DIR));
// After resolving, so a freshly generated (root-created) secret file is chowned too.
dropRootPrivileges(ADDON_DATA_DIR);

// Required, not imported: it boots at module load and must run after the env assignment.
// eslint-disable-next-line @typescript-eslint/no-require-imports
require("./server-production");
