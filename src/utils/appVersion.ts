import { readFileSync } from "node:fs";
import path from "node:path";

let cachedVersion: string | undefined;

/** Version from package.json, resolved relative to the compiled module so it also works inside the packaged asar archive */
export function getAppVersion(): string {
  if (cachedVersion === undefined) {
    const packagePath = path.join(__dirname, "../../package.json");
    const version: unknown = JSON.parse(readFileSync(packagePath, "utf8")).version;
    cachedVersion = String(version);
  }
  return cachedVersion;
}
