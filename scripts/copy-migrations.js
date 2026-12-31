/**
 * Copy .sql migrations from src/ into dist/ after tsc.
 *
 * Both lineages must be copied: the per-household finance schema and the
 * account-level registry schema (Epic 03). A registry migration left behind in
 * src/ makes HouseholdRegistry.open() throw at startup in a packaged build,
 * where __dirname resolves under dist/.
 */
const fs = require("fs");
const path = require("path");

const LINEAGES = ["migrations", "registry-migrations"];

for (const lineage of LINEAGES) {
  const src = path.join("src", "database", lineage);
  const dest = path.join("dist", "database", lineage);
  if (!fs.existsSync(src)) continue;

  fs.mkdirSync(dest, { recursive: true });
  // Stale dist .sql from another branch duplicates versions and aborts startup.
  const srcFiles = new Set(fs.readdirSync(src));
  for (const file of fs.readdirSync(dest)) {
    if (file.endsWith(".sql") && !srcFiles.has(file)) {
      fs.unlinkSync(path.join(dest, file));
      console.log(`Removed stale ${lineage}/${file}`);
    }
  }

  let copied = 0;
  for (const file of fs.readdirSync(src)) {
    if (!file.endsWith(".sql")) continue;
    fs.copyFileSync(path.join(src, file), path.join(dest, file));
    copied++;
  }
  console.log(`Copied ${copied} ${lineage} file(s)`);
}
