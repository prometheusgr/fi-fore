import path from "node:path";
import { createRequire } from "node:module";

// electron unpacks on first require; workers racing on a cold install collide (#2744).
export default function electronGlobalSetup(): void {
  createRequire(path.join(process.cwd(), "package.json"))("electron");
}
