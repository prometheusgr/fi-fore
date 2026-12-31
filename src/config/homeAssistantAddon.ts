// Maps Home Assistant Supervisor add-on options onto server-production's env contract (#125).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Fixed, not an option: the Supervisor includes this mount in Home Assistant backups.
export const ADDON_DATA_DIR = "/data";

// The `node` user baked into the official node base images.
const NODE_USER_ID = 1000;

const GENERATED_SECRET_FILE = "session_secret";

interface AddonOptions {
  session_secret?: string;
}

export interface AddonEnvironment {
  FIFORE_DATA_DIR: string;
  FIFORE_SESSION_SECRET: string;
}

function readAddonOptions(dataDir: string): AddonOptions {
  const optionsPath = path.join(dataDir, "options.json");
  if (!fs.existsSync(optionsPath)) return {};
  let options: unknown;
  try {
    options = JSON.parse(fs.readFileSync(optionsPath, "utf8"));
  } catch (error) {
    throw new Error(
      `Cannot read add-on options from ${optionsPath}: ${(error as Error).message}`,
    );
  }
  if (typeof options !== "object" || options === null) {
    throw new Error(`Cannot read add-on options from ${optionsPath}: not a JSON object`);
  }
  return options as AddonOptions;
}

// Persisted so restarts keep sessions valid; random because a guessable secret lets anyone mint cookies.
function loadOrCreateGeneratedSecret(dataDir: string): string {
  const secretPath = path.join(dataDir, GENERATED_SECRET_FILE);
  // An empty file means an earlier first start died mid-write.
  const existing = fs.existsSync(secretPath)
    ? fs.readFileSync(secretPath, "utf8").trim()
    : "";
  if (existing) return existing;
  const secret = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(secretPath, secret, { mode: 0o600 });
  return secret;
}

export function resolveAddonEnvironment(dataDir: string): AddonEnvironment {
  const options = readAddonOptions(dataDir);
  return {
    FIFORE_DATA_DIR: dataDir,
    FIFORE_SESSION_SECRET:
      options.session_secret || loadOrCreateGeneratedSecret(dataDir),
  };
}

// lstat/lchown: never follow a symlink out of the data directory while still root.
function chownRecursive(target: string, id: number): void {
  const stats = fs.lstatSync(target);
  if (stats.uid !== id || stats.gid !== id) fs.lchownSync(target, id, id);
  if (!stats.isDirectory()) return;
  for (const entry of fs.readdirSync(target)) {
    chownRecursive(path.join(target, entry), id);
  }
}

// The Supervisor starts add-ons as root with a root-owned /data; the server itself never runs as root.
export function dropRootPrivileges(dataDir: string): void {
  if (typeof process.getuid !== "function" || process.getuid() !== 0) return;
  chownRecursive(dataDir, NODE_USER_ID);
  process.setgroups!([NODE_USER_ID]);
  process.setgid!(NODE_USER_ID);
  process.setuid!(NODE_USER_ID);
}
